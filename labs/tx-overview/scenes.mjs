// 주문이 기다리는 곳, 커밋 앞뒤에 보이는 것, 롤백해도 남는 것을 정한 순서로 확인한다.
import { report, session, waitBlocked, waitUntil, pg } from '../tx-common/session.mjs';
import { codeOf, statementsOf } from './book.mjs';
import { PRODUCTS } from './products.mjs';

const [BEGIN, PRICE, SELL] = statementsOf('주문 하나가 보내는 SQL');
const [ORDER, COMMIT] = statementsOf('1줄이 바뀌었을 때 이어 보내는 SQL');
const [, NEXT_ID] = statementsOf('롤백하면 번호가 하나 빈다');
const [SALE, OTHER] = PRODUCTS;
const WAITING = codeOf('DB에서 락을 기다리는 연결 보기');
const sellOf = (product) => SELL.replace(`product_id = ${SALE}`, `product_id = ${product}`);
const LOCK_KEY = 7;

const watch = await session('watch');
const [a, b] = [await session('A'), await session('B')];

const reset = async () => {
  await watch.rows('TRUNCATE product, stock, orders, stock_log');
  await watch.rows(`INSERT INTO product VALUES (${SALE}, now(), 1, 1, 1, 15000, 'sale'), (${OTHER}, now(), 1, 1, 1, 15000, 'other')`);
  await watch.rows(`INSERT INTO stock VALUES (${SALE}, now(), 1, 10), (${OTHER}, now(), 1, 10)`);
  await watch.rows('ALTER SEQUENCE order_id_seq RESTART WITH 1001');
};
const stockOf = async (product, s = watch) => (await s.one('SELECT quantity FROM stock WHERE product_id = $1', [product])).quantity;
const count = async (table) => (await watch.one(`SELECT count(*)::int AS n FROM ${table}`)).n;

const wholeOrder = async () => {
  await reset();
  await a.rows(BEGIN);
  const { price } = await a.one(PRICE);
  await a.rows(SELL);
  await a.rows(ORDER);
  await a.rows(COMMIT);
  return { price, stock: await stockOf(SALE), orders: await count('orders') };
};

// 품절이면 0줄이라 주문을 저장하지 않고 롤백한다.
const soldOut = async () => {
  await reset();
  await watch.rows(`UPDATE stock SET quantity = 0 WHERE product_id = ${SALE}`);
  await a.rows(BEGIN);
  const { count: changed } = await a.run(SELL);
  if (changed === 1) await a.rows(ORDER);
  await a.rows(changed === 1 ? COMMIT : 'ROLLBACK');
  return { changed, stock: await stockOf(SALE), orders: await count('orders') };
};

const stateOf = async (pid) => {
  const row = await watch.one('SELECT state, wait_event_type FROM pg_stat_activity WHERE pid = $1', [pid]);
  return row && [row.state, row.wait_event_type];
};
const finished = (promise) => {
  const box = { done: false };
  box.end = promise.then((value) => { box.done = true; return value; });
  return box;
};
// 연결 둘을 나눠 쓰는 주문 셋. 셋째는 다른 상품이다.
const threeOrders = async (end) => {
  await reset();
  const pool = new pg.Pool({ max: 2 });
  const first = await pool.connect();
  await first.query(BEGIN);
  await first.query(SELL);
  const second = await pool.connect();
  await second.query(BEGIN);
  const selling = finished(second.query(SELL));
  await waitBlocked(watch, second.processID);
  const borrowing = finished(pool.connect());
  await waitUntil(() => pool.waitingCount === 1, '셋째가 풀에서 기다림');
  const seen = {
    waitingCount: pool.waitingCount,
    first: await stateOf(first.processID), second: await stateOf(second.processID),
    connections: (await watch.one(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE backend_type = 'client backend' AND application_name = ''`)).n,
    book: (await watch.rows(WAITING)).map((row) => row.pid === second.processID),
    done: [selling.done, borrowing.done],
  };
  await first.query(end);
  first.release();
  await selling.end;
  const third = await borrowing.end;
  const reused = third.processID === first.processID;
  await third.query(sellOf(OTHER));
  await second.query(COMMIT);
  [second, third].forEach((client) => client.release());
  const idle = (await watch.rows(WAITING)).length;
  await pool.end();
  return { ...seen, reused, idle, stock: [await stockOf(SALE), await stockOf(OTHER)] };
};

// 첫째가 끝나기 전과 뒤에 다른 요청이 읽고 줄인다.
const around = async (end) => {
  await reset();
  await a.rows(BEGIN);
  await a.rows(SELL);
  const before = await stockOf(SALE);
  await b.rows('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await stockOf(SALE, b);
  const other = await session('other');
  const pending = other.run(`${SELL} RETURNING quantity`);
  await waitBlocked(watch, other.pid);
  await a.rows(end);
  const { rows } = await pending;
  const old = await stockOf(SALE, b);
  await b.rows('COMMIT');
  await other.end();
  return { before, sold: rows[0].quantity, old };
};
const readAfter = async (end) => {
  await reset();
  await a.rows(BEGIN);
  await a.rows(SELL);
  await a.rows(end);
  return stockOf(SALE);
};

const autocommit = async (wrap) => {
  await reset();
  if (wrap) await a.rows('BEGIN');
  await a.rows(SELL);
  const { code } = await a.run(ORDER.replace('15000', '-1'));
  if (wrap) await a.rows('ROLLBACK');
  return { code, stock: await stockOf(SALE) };
};
const oneStatement = async () => {
  await reset();
  await watch.rows(`UPDATE stock SET quantity = 0 WHERE product_id = ${OTHER}`);
  const { code } = await a.run('UPDATE stock SET quantity = quantity - 1');
  return { code, stock: [await stockOf(SALE), await stockOf(OTHER)] };
};

const savepoint = async () => {
  await reset();
  await a.rows('BEGIN');
  await a.rows(sellOf(SALE));
  await a.rows('SAVEPOINT here');
  await a.rows(sellOf(OTHER));
  const tryLock = async (product) => (await b.run(`SELECT 1 FROM stock WHERE product_id = ${product} FOR UPDATE NOWAIT`)).code ?? 'ok';
  const before = [await tryLock(SALE), await tryLock(OTHER)];
  await a.rows('ROLLBACK TO SAVEPOINT here');
  const after = [await tryLock(SALE), await tryLock(OTHER)];
  await a.rows('ROLLBACK');
  return { before, after };
};

const overwrite = async () => {
  await reset();
  for (const s of [a, b]) await s.rows('BEGIN');
  const read = [await stockOf(SALE, a), await stockOf(SALE, b)];
  const ends = [];
  for (const [i, s] of [a, b].entries()) {
    await s.rows(`UPDATE stock SET quantity = $1 WHERE product_id = ${SALE}`, [read[i] - 1]);
    ends.push((await s.run('COMMIT')).ok);
  }
  return { read, saved: read.map((n) => n - 1), ends, stock: await stockOf(SALE) };
};

const leftovers = async () => {
  await reset();
  const memory = { stock: await stockOf(SALE) };
  let mails = 0;
  await a.rows(BEGIN);
  await a.rows(SELL);
  await b.rows(`INSERT INTO stock_log VALUES (${SALE}, -1)`);
  mails += 1;
  memory.stock -= 1;
  const id = Number(Object.values(await a.one(NEXT_ID))[0]);
  await a.rows('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
  await a.rows('ROLLBACK');
  const held = !(await b.one('SELECT pg_try_advisory_lock($1) AS got', [LOCK_KEY])).got;
  await a.rows('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
  await a.rows(BEGIN);
  await a.rows('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
  await a.rows('ROLLBACK');
  const heldByTransaction = !(await b.one('SELECT pg_try_advisory_lock($1) AS got', [LOCK_KEY])).got;
  await b.rows('SELECT pg_advisory_unlock_all()');
  return { stock: await stockOf(SALE), logs: await count('stock_log'), mails, memory: memory.stock, id, next: Number(Object.values(await a.one(NEXT_ID))[0]), held, heldByTransaction };
};
// 롤백한 주문을 처음부터 다시 실행한다.
const runTwice = async () => {
  await reset();
  let mails = 0;
  for (const end of ['ROLLBACK', 'COMMIT']) {
    await a.rows(BEGIN);
    await a.rows(SELL);
    await b.rows(`INSERT INTO stock_log VALUES (${SALE}, -1)`);
    mails += 1;
    await a.rows(end);
  }
  return { stock: await stockOf(SALE), logs: await count('stock_log'), mails };
};
const tableChanges = async () => {
  await a.rows(BEGIN);
  await a.rows('CREATE TABLE made (id int)');
  await a.rows('ALTER TABLE stock_log ADD COLUMN added int');
  await a.rows('ROLLBACK');
  return watch.one(`SELECT to_regclass('made') AS made, (SELECT count(*)::int FROM pg_attribute WHERE attrelid = 'stock_log'::regclass AND attname = 'added') AS added`);
};
// 번호를 받은 트랜잭션이 열려 있어도 다음 번호를 바로 받는다.
const sequenceDoesNotWait = async () => {
  await reset();
  await a.rows(BEGIN);
  await a.rows(NEXT_ID);
  await b.rows("SET lock_timeout = '1s'");
  const { ok } = await b.run(NEXT_ID);
  await b.rows('RESET lock_timeout');
  await a.rows('ROLLBACK');
  return ok;
};
const bookSequence = async () => {
  await reset();
  const got = [];
  for (const sql of statementsOf('롤백하면 번호가 하나 빈다')) got.push((await a.rows(sql))[0]?.nextval);
  return got.filter(Boolean).map(Number);
};

report({
  wholeOrder: await wholeOrder(), soldOut: await soldOut(),
  commit: await threeOrders('COMMIT'), rollback: await threeOrders('ROLLBACK'),
  aroundCommit: { ...await around('COMMIT'), after: await readAfter('COMMIT') },
  aroundRollback: { ...await around('ROLLBACK'), after: await readAfter('ROLLBACK') },
  loose: await autocommit(false), wrapped: await autocommit(true), oneStatement: await oneStatement(),
  savepoint: await savepoint(), overwrite: await overwrite(), leftovers: await leftovers(), runTwice: await runTwice(), tableChanges: await tableChanges(),
  sequenceDoesNotWait: await sequenceDoesNotWait(), bookSequence: await bookSequence(), poolDefault: new pg.Pool().options.max,
});
process.exit(0);
