// 회원 42가 상품 7을 2개까지만 살 수 있을 때, 겹친 두 주문을 정한 순서로 보낸다.
import { runFile, waitFor } from '../pg-common/pg.mjs';

export const RC = 'READ COMMITTED';
export const RR = 'REPEATABLE READ';
export const SER = 'SERIALIZABLE';
export const CUSTOMER = 42;
export const PRODUCT = 7;
export const FIRST_ORDER = 90001;
const LIMIT = 2;
const OLD_ORDERS = 10_000;

export const fill = (sql, values) => sql.replace(/\$(\d)/g, (_, n) => values[n - 1]);
export const begin = (level) => `BEGIN ISOLATION LEVEL ${level}`;

export const COUNT = `SELECT coalesce(sum(i.quantity), 0) FROM orders o JOIN order_item i ON i.order_id = o.id
  WHERE o.customer_id = ${CUSTOMER} AND i.product_id = ${PRODUCT} AND o.status <> 'cancelled'`;
export const insertOrder = (id, quantity = 2) => `INSERT INTO orders VALUES (${id}, ${CUSTOMER}, now(), now(), 1, 30000, 'paid', 'ORD-${id}');
  INSERT INTO order_item VALUES (${id}, ${id}, ${PRODUCT}, ${quantity}, 15000)`;
export const TABLE = `CREATE TABLE purchase_total (customer_id bigint, product_id bigint,
  quantity integer NOT NULL CHECK (quantity BETWEEN 0 AND 2), PRIMARY KEY (customer_id, product_id))`;
export const UPSERT = `INSERT INTO purchase_total AS t VALUES ($1, $2, $3)
  ON CONFLICT (customer_id, product_id) DO UPDATE SET quantity = t.quantity + EXCLUDED.quantity
  WHERE t.quantity + EXCLUDED.quantity <= 2 RETURNING quantity`;
const LOCK_PRODUCT = `SELECT id FROM product WHERE id = ${PRODUCT} FOR UPDATE`;
const SELL = `UPDATE stock SET quantity = quantity - 2 WHERE product_id = ${PRODUCT} AND quantity >= 2`;

export const prepare = async (server, db) => {
  runFile(server, 'schema.sql', { tables: 'product,stock,orders,order_item' });
  await db.query(`INSERT INTO product VALUES (${PRODUCT}, now(), 1, 1, 1, 15000, 'p')`);
  await db.query(`INSERT INTO stock VALUES (${PRODUCT}, now(), 1, 100)`);
  // 회원 42는 이 상품을 산 적이 없다. 다른 주문 1만 건은 100번부터의 회원이 다른 상품까지 섞어 샀다.
  await db.query(`INSERT INTO orders SELECT n, 100 + n % 5000, now(), now(), 1, 15000, 'paid', 'ORD-' || n FROM generate_series(1, ${OLD_ORDERS}) n`);
  await db.query(`INSERT INTO order_item SELECT n, n, 1 + n % 1000, 1, 15000 FROM generate_series(1, ${OLD_ORDERS}) n`);
  await db.query('CREATE INDEX ON orders (customer_id); CREATE INDEX ON order_item (order_id)');
  await db.query('ANALYZE');
};

export const resetOrders = async (db) => {
  await db.query(`DELETE FROM order_item WHERE order_id > ${OLD_ORDERS}`);
  await db.query(`DELETE FROM orders WHERE id > ${OLD_ORDERS}`);
  await db.query('UPDATE stock SET quantity = 100');
};

export const waitBlocked = (watch, pid, by) =>
  waitFor(async () => {
    const [row] = await watch.query(`SELECT wait_event_type, pg_blocking_pids(pid) FROM pg_stat_activity WHERE pid = ${pid}`);
    return row?.[0] === 'Lock' && row[1] === `{${by}}`;
  }, `${pid}이 ${by}를 기다림`);

const finish = (link, code) => link.query(code === '00000' ? 'COMMIT' : 'ROLLBACK');
const sold = async (db) => Number(await db.value(COUNT));

// 둘 다 세고, 둘 다 넣는다. 재고까지 고치면 둘째는 재고 행에서 첫째를 기다린다.
export const countThenInsert = async ({ a, b, watch }, { level, end = 'COMMIT', stock = false, count = COUNT, insert = insertOrder }) => {
  await resetOrders(watch);
  await a.query(begin(level));
  await b.query(begin(level));
  const seen = [Number(await a.value(count)), Number(await b.value(count))];
  await a.query(insert(FIRST_ORDER));
  await b.query(insert(FIRST_ORDER + 1));
  if (!stock) {
    await a.query(end);
    await b.query('COMMIT');
    return { seen, code: '00000', sold: await sold(watch) };
  }
  await a.query(SELL);
  const pending = b.run(SELL);
  await waitBlocked(watch, b.pid, a.pid);
  await a.query(end);
  const { code } = await pending;
  await finish(b, code);
  return { seen, code, sold: await sold(watch) };
};

// 첫째가 끝난 뒤에 둘째가 센다. 앱은 한도를 넘으면 넣지 않는다.
export const oneByOne = async ({ a, b, watch }) => {
  await resetOrders(watch);
  await a.query('BEGIN');
  const first = Number(await a.value(COUNT));
  await a.query(insertOrder(FIRST_ORDER));
  await a.query('COMMIT');
  return { seen: [first, Number(await b.value(COUNT))], sold: await sold(watch) };
};

export const resetTotal = async (db, { table = TABLE, start } = {}) => {
  await db.query('DROP TABLE IF EXISTS purchase_total');
  await db.query(table);
  if (start !== undefined) await db.query(`INSERT INTO purchase_total VALUES (${CUSTOMER}, ${PRODUCT}, ${start})`);
};
export const totals = async (db) => (await db.query('SELECT quantity FROM purchase_total ORDER BY 1')).map(([n]) => Number(n));
export const buy = (link, quantity, sql = UPSERT) => link.run(fill(sql, [CUSTOMER, PRODUCT, quantity]));
const outcome = ({ code, rows }) => (code === '00000' ? rows.length : code);

export const buyAlone = async ({ a, watch }, { quantity, sql, ...table }) => {
  await resetTotal(watch, table);
  return { second: outcome(await buy(a, quantity, sql)), totals: await totals(watch) };
};

// 첫째가 합계 행을 넣거나 고친 채 열어 두고, 둘째가 기다리는 것을 확인한 뒤 첫째를 끝낸다.
export const buyTogether = async ({ a, b, watch }, { first, second, end = 'COMMIT', level = RC, sql, ...table }) => {
  await resetTotal(watch, table);
  await a.query(begin(level));
  await b.query(begin(level));
  await b.query('SELECT count(*) FROM purchase_total');
  const one = await buy(a, first, sql);
  const pending = buy(b, second, sql);
  await waitBlocked(watch, b.pid, a.pid);
  await a.query(end);
  const two = await pending;
  await finish(b, two.code);
  return { first: outcome(one), second: outcome(two), totals: await totals(watch) };
};

// 0줄로 끝난 문장이 합계 행을 쥐고 있는지 다른 연결에서 본다.
export const zeroRowsKeepsLock = async ({ a, b, watch }) => {
  await resetTotal(watch, { start: LIMIT });
  await a.query('BEGIN');
  const zero = outcome(await buy(a, 1));
  const probe = 'SELECT 1 FROM purchase_total FOR UPDATE NOWAIT';
  const during = (await b.run(probe)).code;
  await a.query('ROLLBACK');
  return { zero, during, after: (await b.run(probe)).code };
};

// 고쳐 보고 0줄이면 넣기. 둘 다 0줄을 받은 뒤 둘 다 넣는다.
export const updateThenInsert = async ({ a, b, watch }, { key }) => {
  await resetTotal(watch, { table: key ? TABLE : TABLE.replace(', PRIMARY KEY (customer_id, product_id)', '') });
  const update = `UPDATE purchase_total SET quantity = quantity + 2 WHERE customer_id = ${CUSTOMER} AND product_id = ${PRODUCT} AND quantity + 2 <= 2 RETURNING quantity`;
  const insert = `INSERT INTO purchase_total VALUES (${CUSTOMER}, ${PRODUCT}, 2)`;
  await a.query('BEGIN');
  await b.query('BEGIN');
  const changed = [(await a.query(update)).length, (await b.query(update)).length];
  await a.query(insert);
  const pending = b.run(insert);
  if (key) await waitBlocked(watch, b.pid, a.pid);
  await a.query('COMMIT');
  const { code } = await pending;
  await finish(b, code);
  return { changed, code, totals: await totals(watch) };
};

// 이미 있는 상품 행을 먼저 잠그고 센다. 둘째의 앱도 한도를 넘으면 넣지 않는다.
export const lockThenCount = async ({ a, b, watch }, { level, end = 'COMMIT', lock = LOCK_PRODUCT, count = COUNT }) => {
  await resetOrders(watch);
  await a.query(begin(level));
  await a.query(lock);
  await a.query(insertOrder(FIRST_ORDER));
  await b.query(begin(level));
  const pending = b.run(lock);
  await waitBlocked(watch, b.pid, a.pid);
  await a.query(end);
  const { code } = await pending;
  const seen = Number(await b.value(count));
  if (seen + 2 <= LIMIT) await b.query(insertOrder(FIRST_ORDER + 1));
  await b.query('COMMIT');
  return { code, seen, sold: await sold(watch) };
};

export const skipLock = async ({ a, b, watch }) => {
  await resetOrders(watch);
  await a.query('BEGIN');
  await a.query(LOCK_PRODUCT);
  await a.query(insertOrder(FIRST_ORDER));
  const seen = Number(await b.value(COUNT));
  await b.query(insertOrder(FIRST_ORDER + 1));
  await a.query('COMMIT');
  return { seen, sold: await sold(watch) };
};
