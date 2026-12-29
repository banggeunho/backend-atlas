// SERIALIZABLE 트랜잭션들이 읽고, 넣고, 정한 순서로 커밋한다. 무엇을 기억했고 누가 40001을 받는지 돌려준다.
import { report, session, waitBlocked } from '../tx-common/session.mjs';
import { FAR, NEAR, OLD, OLD_ROWS, THREE } from './buyers.mjs';

const SER = 'SERIALIZABLE';
const COUNT_ONE = 'SELECT coalesce(sum(quantity), 0)::int AS n FROM purchase WHERE customer_id = $1 AND product_id = 7';
const COUNT = `SELECT coalesce(sum(i.quantity), 0)::int AS n FROM orders o JOIN order_item i ON i.order_id = o.id
  WHERE o.customer_id = $1 AND i.product_id = 7 AND o.status <> 'cancelled'`;

const watch = await session('watch');
const [a, b, c] = [await session('A'), await session('B'), await session('C')];

const resetOne = async ({ index = true } = {}) => {
  await watch.rows('TRUNCATE purchase RESTART IDENTITY');
  await watch.rows(`INSERT INTO purchase (customer_id, product_id, quantity) SELECT n * 2, 7, 1 FROM generate_series(1, ${OLD_ROWS}) n`);
  await watch.rows('DROP INDEX IF EXISTS purchase_customer');
  if (index) await watch.rows('CREATE INDEX purchase_customer ON purchase (customer_id, product_id)');
  await watch.rows('VACUUM ANALYZE purchase');
};

const FOREIGN_KEY = 'order_item_order_fk';
const insertOrder = `INSERT INTO orders SELECT id, $1, now(), now(), 1, 15000, 'paid', 'ORD-' || id FROM (SELECT nextval('order_ids') AS id) RETURNING id`;
const insertItem = 'INSERT INTO order_item VALUES ($1, $1, 7, $2, 15000)';
const order = async (s, customer, quantity = 1) => {
  const { id } = await s.one(insertOrder, [customer]);
  await s.rows(insertItem, [id, quantity]);
};
const resetOrders = async ({ foreignKey = false, recent = [] } = {}) => {
  await watch.rows(`ALTER TABLE order_item DROP CONSTRAINT IF EXISTS ${FOREIGN_KEY}`);
  await watch.rows('TRUNCATE orders, order_item, stock_row');
  await watch.rows(`ALTER SEQUENCE order_ids RESTART WITH ${OLD_ROWS + 1}`);
  await watch.rows(`INSERT INTO orders SELECT n, n * 2, now(), now(), 1, 15000, 'paid', 'ORD-' || n FROM generate_series(1, ${OLD_ROWS}) n`);
  await watch.rows(`INSERT INTO order_item SELECT n, n, 1 + n % 1000, 1, 15000 FROM generate_series(1, ${OLD_ROWS}) n`);
  await watch.rows('INSERT INTO stock_row VALUES (7, 100)');
  for (const customer of recent) await order(watch, customer);
  await watch.rows('DROP INDEX IF EXISTS orders_customer, order_item_order');
  await watch.rows('CREATE INDEX orders_customer ON orders (customer_id)');
  await watch.rows('CREATE INDEX order_item_order ON order_item (order_id)');
  if (foreignKey) await watch.rows(`ALTER TABLE order_item ADD CONSTRAINT ${FOREIGN_KEY} FOREIGN KEY (order_id) REFERENCES orders (id)`);
  await watch.rows('VACUUM ANALYZE orders, order_item');
};

const remembered = async (s) => (await watch.rows(
  `SELECT l.relation::regclass::text AS rel, l.locktype AS kind, l.page FROM pg_locks l
    WHERE l.mode = 'SIReadLock' AND l.pid = $1 ORDER BY 1, 2, 3, l.tuple`, [s.pid])).map((r) => [r.rel, r.kind, r.page]);
const planOf = async (count, customer) =>
  (await watch.rows(`EXPLAIN (COSTS OFF) ${count.replaceAll('$1', customer)}`)).map((r) => r['QUERY PLAN'].trim());

const commit = async (s) => (await s.run('COMMIT')).code ?? 'ok';
// buyers의 순서대로 읽고 넣은 뒤, commits의 순서대로 커밋한다.
const overlap = async ({ count, buy, buyers, commits, level = SER }) => {
  const seen = [];
  for (const [s, customer] of buyers) {
    await s.rows(`BEGIN ISOLATION LEVEL ${level}`);
    const { n } = await s.one(count, [customer]);
    seen.push({ n, locks: await remembered(s) });
  }
  for (const [s, customer] of buyers) await buy(s, customer);
  const inserted = await Promise.all(buyers.map(([s]) => remembered(s)));
  const ends = {};
  for (const s of commits ?? buyers.map(([x]) => x)) ends[s.name] = await commit(s);
  return { seen, inserted, ends };
};

const buyOne = (s, customer) => s.rows('INSERT INTO purchase (customer_id, product_id, quantity) VALUES ($1, 7, 1)', [customer]);
const one = async (x, y, { index, buyers = [x, y] } = {}) => {
  await resetOne({ index });
  const result = await overlap({ count: COUNT_ONE, buyers: [[a, x], [b, y]], buy: async (s, customer) => buyers.includes(customer) && buyOne(s, customer) });
  return { ...result, plan: await planOf(COUNT_ONE, x) };
};
const two = async (x, y, options) => {
  await resetOrders(options);
  return { ...await overlap({ count: COUNT, buy: order, buyers: [[a, x], [b, y]] }), plan: await planOf(COUNT, x) };
};
const three = async (foreignKey, commits) => {
  await resetOrders({ foreignKey });
  return overlap({ count: COUNT, buy: order, buyers: [a, b, c].map((s, i) => [s, THREE[i]]), commits });
};

// 같은 재고 행까지 고친다. 둘째는 재고 행에서 첫째의 커밋을 기다린다.
const withStock = async (level) => {
  await resetOrders();
  const sell = 'UPDATE stock_row SET quantity = quantity - 1 WHERE product_id = 7';
  for (const [s, customer] of [[a, THREE[0]], [b, THREE[2]]]) {
    await s.rows(`BEGIN ISOLATION LEVEL ${level}`);
    await s.one(COUNT, [customer]);
    await order(s, customer);
  }
  await a.rows(sell);
  const pending = b.run(sell);
  await waitBlocked(watch, b.pid);
  const first = await commit(a);
  const { ok, code, message } = await pending;
  await b.run('ROLLBACK');
  return { first, update: ok ? 'ok' : code, message };
};

// 먼저 온 요청이 행을 지우면 메시지의 끝이 다르다.
const rowDeleted = async () => {
  await resetOrders();
  await a.rows('BEGIN');
  await a.rows('DELETE FROM stock_row WHERE product_id = 7');
  await b.rows(`BEGIN ISOLATION LEVEL ${SER}`);
  await b.one(COUNT, [NEAR[0]]);
  const pending = b.run('UPDATE stock_row SET quantity = quantity - 1 WHERE product_id = 7');
  await waitBlocked(watch, b.pid);
  const first = await commit(a);
  const { code, message } = await pending;
  await b.run('ROLLBACK');
  return { first, code, message };
};

// 한쪽만 SERIALIZABLE이면 3장의 사고가 그대로 난다.
const mixed = async (levelA, levelB) => {
  await resetOrders();
  for (const [s, level] of [[a, levelA], [b, levelB]]) {
    await s.rows(`BEGIN ISOLATION LEVEL ${level}`);
    await s.one(COUNT, [NEAR[0]]);
  }
  for (const s of [a, b]) await order(s, NEAR[0], 2);
  const ends = [await commit(a), await commit(b)];
  return { ends, total: (await watch.one(COUNT, [NEAR[0]])).n };
};

// 항목이 있는 마지막 잎 페이지.
const lastPage = async () => {
  await watch.rows('CREATE EXTENSION IF NOT EXISTS pageinspect');
  const { page } = await watch.one(`SELECT max(blkno)::int AS page FROM generate_series(1, pg_relation_size('order_item_order') / 8192 - 1) n,
    LATERAL bt_page_stats('order_item_order', n) WHERE type = 'l' AND btpo_next = 0`);
  return page;
};

const rowsOf = async (table) => (await watch.one(`SELECT count(*)::int AS n FROM ${table}`)).n;

const doNotBlock = async () => {
  await resetOrders();
  await a.rows(`BEGIN ISOLATION LEVEL ${SER}`);
  await a.one(COUNT, [NEAR[0]]);
  await b.rows("SET lock_timeout = '1s'");
  await b.rows('BEGIN');
  await order(b, NEAR[0]);
  const done = await commit(b);
  await b.rows('RESET lock_timeout');
  await a.rows('ROLLBACK');
  return done;
};

const SCENES = {
  same: () => one(NEAR[0], NEAR[0]), samePage: () => one(...NEAR), far: () => one(...FAR), noIndex: () => one(...FAR, { index: false }),
  readOnlyNeighbor: () => one(...NEAR, { buyers: [NEAR[0]] }), readOnlyNeighborB: () => one(...NEAR, { buyers: [NEAR[1]] }),
  sameCustomer: () => two(NEAR[0], NEAR[0]), joinSamePage: () => two(...NEAR), joinFar: () => two(...FAR), joinOld: () => two(...OLD),
  joinRecent: () => two(...FAR, { recent: FAR }), joinRecentKey: () => two(...FAR, { recent: FAR, foreignKey: true }),
  threeFirst: () => three(true, [c, a, b]), threeLast: () => three(true, [a, b, c]), threeNoKey: () => three(false, [c, a, b]),
  stockSer: () => withStock(SER), stockRr: () => withStock('REPEATABLE READ'),
  rowDeleted, bothSer: () => mixed(SER, SER), oneLow: () => mixed(SER, 'READ COMMITTED'), oneRr: () => mixed('REPEATABLE READ', SER),
  doNotBlock, lastPage: async () => { await resetOrders({ recent: FAR }); return lastPage(); },
  count: async () => COUNT,
  sizes: async () => { await resetOne(); await resetOrders(); return [await rowsOf('purchase'), await rowsOf('orders')]; },
};
const names = process.argv.slice(2);
const results = {};
for (const name of names.length ? names : Object.keys(SCENES)) results[name] = await SCENES[name]();
report(results);
process.exit(0);
