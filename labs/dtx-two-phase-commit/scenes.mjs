// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다. 주문 DB와 재고 DB를 두 단계로 커밋한다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { named, openDatabases, stopsAt, untilStopped } from '../dtx-common/databases.mjs';
import { report, session, sleep, waitBlocked } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/03-two-phase-commit');
const prepare = named(book.codeOf('두 DB에 준비시키기'));
const DECIDE = named(book.codeOf('결정을 한 번만 적기'));
const LEFT = book.codeOf('남은 준비된 트랜잭션 찾기');

const open = () => openDatabases({
  order_db: `CREATE TABLE orders (id bigint PRIMARY KEY, status text); ${book.codeOf('결정을 적는 표')}`,
  stock_db: 'CREATE TABLE stock (product_id int PRIMARY KEY, quantity int NOT NULL); INSERT INTO stock VALUES (7, 10), (8, 10)',
});
const connect = async () => ({ order_db: await session('order', { database: 'order_db' }), stock_db: await session('stock', { database: 'stock_db' }) });

const decide = async (db, id, wish) => {
  await db.rows(DECIDE.saveVerdict, [id, wish]);
  return (await db.one(DECIDE.readVerdict, [id])).verdict;
};
const finishOne = async (db, gid, verdict) => {
  const { ok, code } = await db.run(`${verdict === 'commit' ? 'COMMIT' : 'ROLLBACK'} PREPARED '${gid}'`);
  // 42704는 그 이름이 없다는 뜻이다. 결정이 하나뿐이라 이미 같은 결정으로 끝난 것이다.
  if (!ok && code !== '42704') throw new Error(code);
  return ok;
};
// 1줄을 줄였을 때만 준비한다.
const takeStock = async (db) => {
  const [begin, update] = prepare.inStockDb.split(/(?<=BEGIN;)/);
  await db.rows(begin);
  const { count } = await db.run(update);
  await db.rows(count === 1 ? prepare.prepareStock : 'ROLLBACK');
  return count === 1;
};
const giveUp = async (dbs) => {
  const verdict = await decide(dbs.order_db, 4127, 'abort');
  await finishOne(dbs.order_db, 'order-4127', verdict);
  return verdict;
};
const place = async (dbs, stop = () => {}) => {
  await dbs.order_db.rows(prepare.inOrderDb);
  stop('orderPrepared');
  if (!await takeStock(dbs.stock_db)) return giveUp(dbs);
  stop('bothPrepared');
  const verdict = await decide(dbs.order_db, 4127, 'commit');
  stop('decided');
  await finishOne(dbs.order_db, 'order-4127', verdict);
  stop('orderDone');
  await finishOne(dbs.stock_db, 'stock-4127', verdict);
  return verdict;
};
const recover = async (dbs) => {
  // 서버가 나뉘면 뷰도 따로라 두 DB에서 모두 찾는다.
  const left = (await Promise.all(Object.values(dbs).map((db) => db.rows(LEFT)))).flat();
  if (left.length === 0) return null;
  const verdict = await decide(dbs.order_db, 4127, 'abort');
  for (const [db, gid] of [[dbs.order_db, 'order-4127'], [dbs.stock_db, 'stock-4127']]) await finishOne(db, gid, verdict);
  return verdict;
};
const status = async (dbs) => {
  const gids = (await dbs.order_db.rows('SELECT gid FROM pg_prepared_xacts')).map((row) => row.gid);
  const order = (await dbs.order_db.rows('SELECT 1 FROM orders')).length === 1;
  const taken = (await dbs.stock_db.one('SELECT quantity FROM stock WHERE product_id = 7')).quantity === 9;
  const side = (gid, done) => (gids.includes(gid) ? 'prepared' : done ? 'committed' : 'none');
  return { order: side('order-4127', order), stock: side('stock-4127', taken), decision: (await dbs.order_db.one('SELECT verdict FROM decision'))?.verdict ?? null };
};
const end = (dbs) => Promise.all(Object.values(dbs).map((db) => db.end()));

const scenes = {
  async stops() {
    const rows = [];
    for (const point of ['orderPrepared', 'bothPrepared', 'decided', 'orderDone']) {
      const dbs = await open();
      await untilStopped(() => place(dbs, stopsAt(point)));
      const stopped = await status(dbs);
      await end(dbs);
      const fresh = await connect();
      rows.push({ stopped, verdict: await recover(fresh), after: await status(fresh) });
      await end(fresh);
    }
    return rows;
  },
  // 준비만 끝낸 채로 둔다. 다음 장면이 이어서 본다.
  async leave() {
    const dbs = await open();
    await untilStopped(() => place(dbs, stopsAt('bothPrepared')));
    await end(dbs);
    return true;
  },
  async others() {
    const { stock_db: db } = await connect();
    await db.rows(`SET lock_timeout = '500ms'`);
    const sameRow = await db.run('UPDATE stock SET quantity = quantity - 1 WHERE product_id = 7');
    const read = await db.one('SELECT quantity FROM stock WHERE product_id = 7');
    const otherRow = await db.run('UPDATE stock SET quantity = quantity - 1 WHERE product_id = 8');
    const locks = await db.rows(`SELECT DISTINCT pid FROM pg_locks WHERE relation = 'stock'::regclass`);
    return { sameRow: sameRow.ok ? 'ok' : sameRow.code, read: read.quantity, otherRow: otherRow.ok, holders: locks.map((row) => row.pid), pid: db.pid };
  },
  async finish() {
    const dbs = await connect();
    const verdict = await recover(dbs);
    const { ok } = await dbs.stock_db.run('UPDATE stock SET quantity = quantity - 1 WHERE product_id = 7');
    return { verdict, ok };
  },
  // 두 확정 사이에 읽으면 한쪽만 보인다.
  async between() {
    const dbs = await open();
    await untilStopped(() => place(dbs, stopsAt('orderDone')));
    const seen = { order: (await dbs.order_db.rows('SELECT 1 FROM orders')).length, stock: (await dbs.stock_db.one('SELECT quantity FROM stock WHERE product_id = 7')).quantity };
    await recover(dbs);
    return seen;
  },
  // 느린 조정자와 복구가 겹쳐도 먼저 적힌 결정 하나를 함께 따른다.
  async race() {
    const dbs = await open();
    await untilStopped(() => place(dbs, stopsAt('bothPrepared')));
    const other = await connect();
    const verdicts = [await recover(other), await decide(dbs.order_db, 4127, 'commit')];
    return { verdicts, again: await finishOne(dbs.stock_db, 'stock-4127', verdicts[1]), after: await status(dbs) };
  },
  async soldOut() {
    const dbs = await open();
    await dbs.stock_db.rows('UPDATE stock SET quantity = 0 WHERE product_id = 7');
    const verdict = await place(dbs);
    return { verdict, stock: (await dbs.stock_db.one('SELECT quantity FROM stock WHERE product_id = 7')).quantity, orders: (await dbs.order_db.rows('SELECT 1 FROM orders')).length, left: (await dbs.order_db.rows(LEFT)).length };
  },
  // 서로 반대 순서로 두 DB의 행을 잡으면 어느 DB도 데드락을 알아채지 못한다.
  async crossed() {
    const dbs = await open();
    await dbs.order_db.rows(`INSERT INTO orders VALUES (1, 'x')`);
    const [a, b, watch] = [await connect(), await connect(), await session('watch')];
    const lockOrder = `UPDATE orders SET status = 'y' WHERE id = 1`;
    const lockStock = 'UPDATE stock SET quantity = quantity WHERE product_id = 7';
    for (const db of [a.order_db, a.stock_db, b.order_db, b.stock_db]) await db.rows('BEGIN');
    await a.order_db.rows(lockOrder);
    await b.stock_db.rows(lockStock);
    const waits = [a.stock_db.run(lockStock), b.order_db.run(lockOrder)];
    await waitBlocked(watch, a.stock_db.pid, b.order_db.pid);
    await sleep(3000);
    await waitBlocked(watch, a.stock_db.pid, b.order_db.pid);
    await a.order_db.rows('ROLLBACK');
    await b.stock_db.rows('ROLLBACK');
    return (await Promise.all(waits)).map((result) => result.ok);
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
