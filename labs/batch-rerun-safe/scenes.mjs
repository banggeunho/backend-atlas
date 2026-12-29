// 같은 구간을 다시 실행하거나 겹쳐 실행했을 때 저장 방법마다 남는 것을 견준다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { outcome, report, session, waitBlocked } from '../tx-common/session.mjs';

const book = openChapter('batch/03-rerun-safe');
const ADD = book.codeOf('더해 가는 저장');
const SET = ADD.replace('s.amount + EXCLUDED.amount', 'EXCLUDED.amount');
const UNSENT = book.codeOf('아직 보내지 않은 판매자 고르기');
const SAVE_PRODUCT = book.codeOf('받은 상품을 저장하기');
const RETIRE = book.codeOf('없어진 상품을 판매 중지로 바꾸기');
const OPEN = book.codeOf('아직 확정되지 않은 날인지 잡고 보기');
const DAY = ['2026-12-28', '2026-12-28T00:00:00+09:00', '2026-12-29T00:00:00+09:00'];
const MERGE = `MERGE INTO settlements AS t
  USING (SELECT seller_id, sum(amount) AS amount FROM orders WHERE paid_at >= $2 AND paid_at < $3 AND status = 'paid' GROUP BY seller_id) AS n
  ON t.settle_date = $1 AND t.seller_id = n.seller_id
  WHEN MATCHED AND t.amount <> n.amount THEN UPDATE SET amount = n.amount
  WHEN NOT MATCHED THEN INSERT (settle_date, seller_id, amount) VALUES ($1, n.seller_id, n.amount)
  WHEN NOT MATCHED BY SOURCE AND t.settle_date = $1 THEN DELETE`;

const db = await session('batch');
const reset = async ({ unique = true } = {}) => {
  await db.rows(`DROP TABLE IF EXISTS orders, settlements, sent_mails, products;
    CREATE TABLE orders (seller_id text, amount int, status text DEFAULT 'paid', paid_at timestamptz DEFAULT '2026-12-28T10:00:00+09:00');
    CREATE TABLE settlements (settle_date date NOT NULL, seller_id text NOT NULL, amount bigint);
    CREATE TABLE sent_mails (settle_date date, seller_id text, kind text, PRIMARY KEY (settle_date, seller_id, kind));
    CREATE TABLE products (supplier text, sku text, price int, version int, seen_run int, on_sale boolean DEFAULT true, PRIMARY KEY (supplier, sku));
    INSERT INTO orders VALUES ('가', 10000), ('가', 20000), ('나', 20000), ('다', 10000)`);
  if (unique) await db.rows('ALTER TABLE settlements ADD UNIQUE (settle_date, seller_id)');
};
const cancelLast = () => db.rows(`UPDATE orders SET status = 'canceled' WHERE seller_id = '다'`);
const readDay = async (date = DAY[0]) => Object.fromEntries(
  (await db.rows('SELECT seller_id, sum(amount)::int AS amount FROM settlements WHERE settle_date = $1 GROUP BY 1 ORDER BY 1', [date])).map((r) => [r.seller_id, r.amount]));

const inTransactionOn = (client, beforeCommit = async () => {}) => async (work) => {
  await client.query('BEGIN');
  try {
    const result = await work(client);
    await beforeCommit();
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
};
const replaceWith = async (inTransaction) => (await book.evaluate('구간을 지우고 다시 넣기', { inTransaction }, ['replaceDay'])).replaceDay;
const replaceDay = await replaceWith(inTransactionOn(db.client));
const totals = () => db.rows(`SELECT seller_id, sum(amount) AS amount FROM orders WHERE status = 'paid' GROUP BY 1`);
const saveEach = async (sql) => { for (const { seller_id: seller, amount } of await totals()) await db.rows(sql, [DAY[0], seller, amount]); };
const METHODS = { add: () => saveEach(ADD), upsert: () => saveEach(SET), replace: () => replaceDay(...DAY), merge: () => db.rows(MERGE, DAY) };

const overlap = async ({ unique, filled }) => {
  await reset({ unique });
  if (filled) await replaceDay(...DAY);
  const [a, b] = [await session('a'), await session('b')];
  let release;
  let reached;
  const held = new Promise((resolve) => { release = resolve; });
  const ready = new Promise((resolve) => { reached = resolve; });
  const first = (await replaceWith(inTransactionOn(a.client, () => { reached(); return held; })))(...DAY);
  await ready;
  const second = outcome((async () => { await (await replaceWith(inTransactionOn(b.client)))(...DAY); return { rowCount: 0, rows: [] }; })());
  // 늦은 쪽은 앞의 커밋을 기다리거나(행이나 제약이 있을 때) 그대로 끝난다.
  await Promise.race([second, waitBlocked(db, b.pid)]);
  release();
  await first;
  const { ok, code } = await second;
  await Promise.all([a.end(), b.end()]);
  return { amounts: await readDay(), late: ok ? 'ok' : code };
};

const receive = async (run, items) => { for (const [sku, price, version] of items) await db.rows(SAVE_PRODUCT, ['공급사', sku, price, version, run]); };
const retire = (run) => db.rows(RETIRE, ['공급사', run]);
const onSale = async () => (await db.rows('SELECT sku FROM products WHERE on_sale ORDER BY sku')).map((r) => r.sku);
const ITEMS = ['1', '2', '3', '4', '5', '6'].map((sku) => [sku, 1000, 1]);

const scenes = {
  async rerun() {
    const found = {};
    for (const [name, save] of Object.entries(METHODS)) {
      await reset();
      await db.rows(`INSERT INTO settlements VALUES ('2026-12-27', '다', 777)`);
      await save(); await cancelLast(); await save();
      found[name] = { day: await readDay(), other: await readDay('2026-12-27') };
    }
    return found;
  },
  async overlap() {
    const cases = [];
    for (const unique of [false, true]) for (const filled of [false, true]) cases.push({ unique, filled, ...await overlap({ unique, filled }) });
    return cases;
  },
  // 커밋하기 직전에 실패하면 옛 결과가, 따로 커밋하면 빈 표가 남는다.
  async crash() {
    const crashing = inTransactionOn(db.client, async () => { throw Object.assign(new Error('죽음'), { code: 'DEAD' }); });
    await reset(); await replaceDay(...DAY);
    // 옛 결과와 새 결과를 다르게 해야 되돌아갔는지 알 수 있다.
    await cancelLast();
    await outcome((await replaceWith(crashing))(...DAY));
    const together = await readDay();
    const lostReply = async (work) => { await inTransactionOn(db.client)(work); throw Object.assign(new Error('응답을 잃음'), { code: 'DEAD' }); };
    await outcome((await replaceWith(lostReply))(...DAY));
    const committed = await readDay();
    const separate = { query: async (sql, params) => { if (sql.startsWith('INSERT')) throw Object.assign(new Error('죽음'), { code: 'DEAD' }); return db.client.query(sql, params); } };
    await outcome((await replaceWith((work) => work(separate)))(...DAY));
    return { together, committed, separate: await readDay() };
  },
  async twice() {
    await reset();
    const tests = [];
    const { default: assert } = await import('node:assert/strict');
    await book.evaluate('두 번 실행해 견주는 시험', { test: (_, run) => tests.push(run), replaceDay, readDay, day28: DAY, assert });
    for (const run of tests) await run();
    return tests.length;
  },
  async mail() {
    const key = (seller) => [DAY[0], seller, 'settled'];
    const record = (seller) => db.rows('INSERT INTO sent_mails VALUES ($1, $2, $3)', key(seller));
    // 판매자 가의 두 단계 사이에서 죽고, 다시 실행한다.
    const sendAll = async (order, service, dieAt) => {
      for (const { seller_id: seller } of await db.rows(UNSENT, [DAY[0]])) {
        const steps = { send: () => service(seller), record: () => record(seller) };
        await steps[order[0]]();
        if (seller === dieAt) return;
        await steps[order[1]]();
      }
    };
    const count = async (order, keyed) => {
      await reset(); await replaceDay(...DAY);
      const sent = [];
      const service = (seller) => { if (!keyed || !sent.includes(seller)) sent.push(seller); };
      await sendAll(order, service, '가');
      await replaceDay(...DAY);
      await sendAll(order, service);
      return ['가', '나', '다'].map((seller) => sent.filter((s) => s === seller).length);
    };
    return { after: await count(['send', 'record']), before: await count(['record', 'send']), keyed: await count(['send', 'record'], true) };
  },
  async products() {
    await reset();
    await receive(1, ITEMS); await retire(1);
    await receive(2, [['1', 900, 3]]); await receive(2, [['1', 950, 2]]);
    const price = (await db.one(`SELECT price FROM products WHERE sku = '1'`)).price;
    await receive(2, ITEMS.slice(1, 5)); await retire(2);
    const complete = await onSale();
    await receive(3, ITEMS.slice(0, 2)); await retire(3);
    // 실행 3이 내린 상품을 실행 2의 늦은 응답이 되살리지 못한다.
    await receive(2, ITEMS.slice(2, 5));
    return { price, complete, partial: await onSale() };
  },
  // 첫 쪽(두 상품)만 받고 정리까지 한 실행이 내린 상품 수.
  async partial() {
    await reset();
    await receive(1, ITEMS); await receive(2, ITEMS.slice(0, 2)); await retire(2);
    return ITEMS.length - (await onSale()).length;
  },
  async conditionInWhere() {
    await reset();
    const sql = `INSERT INTO products AS p (supplier, sku, price, version, seen_run) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (supplier, sku) DO UPDATE SET price = EXCLUDED.price, version = EXCLUDED.version, seen_run = EXCLUDED.seen_run WHERE p.version < EXCLUDED.version`;
    for (const run of [1, 2]) await db.rows(sql, ['공급사', '1', 1000, 1, run]);
    await retire(2);
    return onSale();
  },
  async twiceInOne() {
    await reset();
    return (await db.run(`INSERT INTO products (supplier, sku, version) VALUES ('공급사', '1', 3), ('공급사', '1', 4) ON CONFLICT (supplier, sku) DO UPDATE SET version = EXCLUDED.version`)).code;
  },
  // 정산을 바꾸는 쪽이 잡으면 확정이 기다리고, 확정된 뒤에는 0줄이다.
  async confirmed() {
    await db.rows(`DROP TABLE IF EXISTS settle_days; CREATE TABLE settle_days (settle_date date PRIMARY KEY, confirmed_at timestamptz); INSERT INTO settle_days VALUES ('${DAY[0]}')`);
    const [a, b] = [await session('a'), await session('b')];
    await a.rows('BEGIN');
    const open = (await a.rows(OPEN, [DAY[0]])).length;
    const confirming = b.rows('UPDATE settle_days SET confirmed_at = now() WHERE settle_date = $1', [DAY[0]]);
    await waitBlocked(db, b.pid);
    await a.rows('COMMIT');
    await confirming;
    return { open, after: (await a.rows(OPEN, [DAY[0]])).length };
  },
  async oldAfterNew() {
    await reset();
    await replaceDay(...DAY); await METHODS.add();
    const doubled = await readDay();
    await replaceDay(...DAY);
    return { doubled, fixed: await readDay() };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
