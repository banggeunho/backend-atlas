// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다. 주문 서버와 재고 서버는 DB가 다르다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { inTransaction, named, openDatabases, stopsAt, untilStopped } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/02-dual-write');
const own = named(book.codeOf('주문과 요청을 함께 커밋하기'));
const theirs = named(book.codeOf('재고 서버가 한 번만 줄이기'));
const PENDING = book.codeOf('끝나지 않은 요청 하나 가져가기');
const ORDER = { id: 4127, product: 7, quantity: 1 };

const open = () => openDatabases({
  order_db: `CREATE TABLE orders (id bigint PRIMARY KEY, status text NOT NULL); ${book.codeOf('재고 서버에 보낸 요청을 적는 표')}`,
  stock_db: 'CREATE TABLE stock (product_id int PRIMARY KEY, quantity int NOT NULL); INSERT INTO stock VALUES (7, 10); CREATE TABLE taken (order_id bigint PRIMARY KEY, product_id int NOT NULL, quantity int NOT NULL, ok boolean)',
});

const takeBlindly = async (db, { product, quantity }) => (await db.run('UPDATE stock SET quantity = quantity - $2 WHERE product_id = $1 AND quantity >= $2', [product, quantity])).count === 1;
const KEEP = 3 * 86_400_000;
const takeOnce = (db, { id, product, quantity, madeAt = new Date() }) => inTransaction(db, async () => {
  if (Date.now() - madeAt > KEEP) throw new Error('너무 오래된 요청');
  const saved = await db.run(theirs.saveTaken, [id, product, quantity]);
  if (saved.count === 0) {
    const { ok, same } = await db.one(theirs.readResult, [id, product, quantity]);
    if (!same) throw new Error('같은 번호에 다른 내용');
    return ok;
  }
  const { count } = await db.run(theirs.takeStock, [product, quantity]);
  await db.rows(theirs.saveResult, [id, count === 1]);
  return count === 1;
});

const saveOrder = (db, status) => db.rows('INSERT INTO orders VALUES ($1, $2)', [ORDER.id, status]);
const saveBoth = (db) => inTransaction(db, async () => {
  await db.rows(own.saveOrder, [ORDER.id]);
  await db.rows(own.saveRequest, [ORDER.id, ORDER.product, ORDER.quantity]);
});
const settle = (db, id, ok) => inTransaction(db, async () => {
  const { count } = await db.run(own.saveAnswer, [id, ok ? 'done' : 'refused']);
  if (count === 1) await db.rows(own.closeOrder, [id, ok ? 'placed' : 'cancelled']);
});

const flows = {
  async oursFirst({ order_db: o, stock_db: s }, take, stop) { await saveOrder(o, 'placed'); stop('before'); await take(s, ORDER); stop('after'); },
  async theirsFirst({ order_db: o, stock_db: s }, take, stop) { stop('before'); await take(s, ORDER); stop('after'); await saveOrder(o, 'placed'); },
  async intentFirst({ order_db: o, stock_db: s }, take, stop) { await saveBoth(o); stop('before'); const ok = await take(s, ORDER); stop('after'); await settle(o, ORDER.id, ok); },
};
const recover = async ({ order_db: o, stock_db: s }, take) => {
  for (let [row] = await o.rows(PENDING); row; [row] = await o.rows(PENDING)) {
    // 하나가 실패해도 다음 것을 이어 간다. 실패한 것은 1분 뒤 차례가 다시 온다.
    try { await settle(o, row.order_id, await take(s, { id: row.order_id, product: row.product_id, quantity: row.quantity, madeAt: row.created_at })); } catch { /* 다음 차례 */ }
  }
};
const age = (dbs) => dbs.order_db.rows(`UPDATE stock_request SET created_at = now() - interval '5 minutes', next_at = now() - interval '4 minutes'`);
const state = async ({ order_db: o, stock_db: s }) => ({
  order: (await o.one('SELECT status FROM orders'))?.status ?? null,
  taken: 10 - (await s.one('SELECT quantity FROM stock')).quantity,
  pending: (await o.rows(PENDING)).length,
});

const scenes = {
  async traces() {
    const rows = [];
    for (const [flow, place] of [['oursFirst', 'before'], ['theirsFirst', 'after'], ['intentFirst', 'before'], ['intentFirst', 'after']]) {
      const dbs = await open();
      await untilStopped(() => flows[flow](dbs, takeBlindly, stopsAt(place)));
      await age(dbs);
      rows.push(await state(dbs));
    }
    return rows;
  },
  async records() {
    const rows = [];
    for (const [flow, take] of [['oursFirst', takeBlindly], ['intentFirst', takeBlindly], ['oursFirst', takeOnce], ['intentFirst', takeOnce]]) {
      const cells = [];
      for (const place of ['before', 'after']) {
        const dbs = await open();
        await untilStopped(() => flows[flow](dbs, take, stopsAt(place)));
        await age(dbs);
        await recover(dbs, take);
        cells.push((await state(dbs)).taken);
      }
      rows.push(cells);
    }
    return rows;
  },
  // 되살린 작업 둘이 같은 요청을 함께 보내도 재고는 한 번 줄고 둘 다 같은 답을 받는다.
  async together() {
    const dbs = await open();
    const other = await session('other', { database: 'stock_db' });
    const answers = await Promise.all([takeOnce(dbs.stock_db, ORDER), takeOnce(other, ORDER)]);
    return { answers, taken: (await state(dbs)).taken };
  },
  // 앞의 요청이 자꾸 실패해도 뒤의 요청을 가져가고, 사흘이 넘은 것은 가져가지 않는다.
  async oneFails() {
    const dbs = await open();
    for (const id of [1, 2]) { await dbs.order_db.rows(own.saveOrder, [id]); await dbs.order_db.rows(own.saveRequest, [id, 7, 1]); }
    await age(dbs);
    await recover(dbs, (db, order) => { if (Number(order.id) === 1) throw new Error('재고 서버의 오류'); return takeOnce(db, order); });
    const states = (await dbs.order_db.rows('SELECT state FROM stock_request ORDER BY order_id')).map((row) => row.state);
    const old = await takeOnce(dbs.stock_db, { ...ORDER, madeAt: new Date(Date.now() - KEEP - 1000) }).catch((error) => error.message);
    return { states, old };
  },
  async queue() {
    const { order_db: o, stock_db: s } = await open();
    for (const [id, age] of [[1, '2 days'], [2, '1 hour'], [3, '4 days'], [4, '10 seconds']]) {
      await o.rows(own.saveRequest, [id, 7, 1]);
      await o.rows('UPDATE stock_request SET created_at = now() - $2::interval, next_at = now() - $2::interval + interval \'1 minute\' WHERE order_id = $1', [id, age]);
    }
    const taken = [];
    for (let i = 0; i < 3; i += 1) taken.push(Number((await o.rows(PENDING))[0]?.order_id ?? 0));
    await takeOnce(s, ORDER);
    const changed = await takeOnce(s, { ...ORDER, product: 8 }).catch((error) => error.message);
    return { taken, changed };
  },
  // 품절도 적어 두므로, 재고가 다시 들어온 뒤에 같은 번호가 와도 답이 바뀌지 않는다.
  async refused() {
    const dbs = await open();
    await dbs.stock_db.rows('UPDATE stock SET quantity = 0');
    const first = await takeOnce(dbs.stock_db, ORDER);
    await dbs.stock_db.rows('UPDATE stock SET quantity = 10');
    const again = await takeOnce(dbs.stock_db, ORDER);
    await saveBoth(dbs.order_db);
    await settle(dbs.order_db, ORDER.id, again);
    return { first, again, ...(await state(dbs)) };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
