// 두 연결의 문장을 정한 순서로 보내, 무엇이 보이고 무엇을 고치는지 본다.
import { runFile, waitFor } from '../pg-common/pg.mjs';

export const RC = 'READ COMMITTED';
export const RR = 'REPEATABLE READ';
const SELLER = 7;
const NEW_ORDER = 111;
const LIST = `SELECT id, total_amount FROM orders WHERE seller_id = ${SELLER} ORDER BY id`;
const TOTAL = `SELECT count(*), sum(total_amount) FROM orders WHERE seller_id = ${SELLER}`;

export const insertOrder = (id = NEW_ORDER, amount = 40_000) =>
  `INSERT INTO orders VALUES (${id}, 1, now(), now(), ${SELLER}, ${amount}, 'paid', 'ORD-${id}')`;
export const sell = 'UPDATE stock SET quantity = quantity - 1 WHERE product_id = 1 AND quantity >= 1';
export const begin = (level) => `BEGIN ISOLATION LEVEL ${level}`;

export const prepare = async (server, db) => {
  runFile(server, 'schema.sql', { tables: 'orders,stock' });
  await reset(db);
};

export const reset = async (db, quantity = 10) => {
  await db.query('TRUNCATE orders, stock');
  await db.query(`INSERT INTO orders SELECT 100 + n, n, now(), now(), ${SELLER}, 30000, 'paid', 'ORD-' || n FROM generate_series(1, 10) AS n`);
  await db.query(`INSERT INTO stock (product_id, updated_at, warehouse_id, quantity) VALUES (1, now(), 1, ${quantity})`);
};

const sum = (rows) => [rows.length, rows.reduce((total, [, amount]) => total + Number(amount), 0)];
const asNumbers = ([row]) => row.map(Number);

// 새 주문을 언제 저장하고 어떻게 끝낼지 바꿔 가며, 한 트랜잭션에서 목록과 합계를 읽는다.
export const readTwice = async ({ a, b }, { level, when = 'between', end = 'COMMIT', list = LIST, total = TOTAL }) => {
  const save = async (moment) => {
    if (moment !== when) return;
    await b.query('BEGIN');
    await b.query(insertOrder());
    await b.query(end);
  };
  await a.query(level ? begin(level) : 'BEGIN');
  await save('beforeFirst');
  const first = sum(await a.query(list));
  await save('between');
  const second = asNumbers(await a.query(total));
  await a.query('COMMIT');
  return { list: first, total: second };
};

// 첫 조회 전에 넣었지만 두 조회 사이에 커밋한 주문, 끝까지 커밋하지 않은 주문을 본다.
export const readAroundOpenInsert = async ({ a, b }, level) => {
  await b.query('BEGIN');
  await b.query(insertOrder());
  await a.query(begin(level));
  const [open] = asNumbers(await a.query(TOTAL));
  await b.query('COMMIT');
  const [committed] = asNumbers(await a.query(TOTAL));
  await a.query('COMMIT');
  return { open, committed };
};

const waitBlocked = (watch, pid, by) =>
  waitFor(async () => {
    const [row] = await watch.query(`SELECT wait_event_type, pg_blocking_pids(pid) FROM pg_stat_activity WHERE pid = ${pid}`);
    return row?.[0] === 'Lock' && row[1] === `{${by}}`;
  }, `${pid}이 ${by}를 기다림`);

// A가 재고를 고친 채 열어 두고, B가 같은 행을 고치러 와서 기다린 뒤 A를 끝낸다.
export const sellTogether = async ({ a, b, watch }, { level, quantity, end, first = sell, second = sell }) => {
  await reset(watch, quantity);
  await a.query('BEGIN');
  await a.query(first);
  await b.query(begin(level));
  const seen = Number(await b.value('SELECT quantity FROM stock WHERE product_id = 1'));
  const pending = b.run(`${second} RETURNING quantity`);
  await waitBlocked(watch, b.pid, a.pid);
  await a.query(end);
  const { code, rows } = await pending;
  await b.query(code === '00000' ? 'COMMIT' : 'ROLLBACK');
  return { seen, code, changed: rows.length, left: Number(await watch.value('SELECT quantity FROM stock WHERE product_id = 1')) };
};

// 문장이 시작할 때 조건에 맞지 않던 행은 기다리지도, 다시 찾지도 않는다.
export const restockWhileSelling = async ({ a, b, watch }) => {
  await reset(watch, 0);
  await a.query('BEGIN');
  await a.query('UPDATE stock SET quantity = quantity + 5 WHERE product_id = 1');
  const during = await b.query(`${sell} RETURNING quantity`);
  await a.query('COMMIT');
  const after = await b.query(`${sell} RETURNING quantity`);
  return { during: during.length, after: after.length };
};

// 재고 한 행의 버전 셋을 만들며, 서로 다른 때에 만든 스냅샷 셋을 REPEATABLE READ로 붙잡아 둔다.
export const threeVersions = async (connections) => {
  const { writers: [t1, t2, t3], readers, watch } = connections;
  await reset(watch, 10);
  await watch.query('CREATE EXTENSION IF NOT EXISTS pageinspect');
  const hold = async (reader) => {
    await reader.query(begin(RR));
    const snapshot = await reader.value('SELECT pg_current_snapshot()');
    return snapshot;
  };
  const start = async (writer, sql) => {
    await writer.query('BEGIN');
    await writer.query(sql);
    return Number(await writer.value('SELECT pg_current_xact_id()'));
  };
  const one = await start(t1, sell);
  const snapshots = [await hold(readers[0])];
  await t1.query('COMMIT');
  const two = await start(t2, sell);
  await start(t3, insertOrder());
  await t3.query('COMMIT');
  snapshots.push(await hold(readers[1]));
  await t2.query('COMMIT');
  snapshots.push(await hold(readers[2]));
  const seen = await Promise.all(readers.map((r) => r.query('SELECT xmin, xmax, quantity FROM stock WHERE product_id = 1')));
  const tuples = await watch.query("SELECT t_xmin, t_xmax FROM heap_page_items(get_raw_page('stock', 0)) WHERE t_xmin IS NOT NULL ORDER BY lp");
  await Promise.all(readers.map((r) => r.query('COMMIT')));
  const relative = (id) => (Number(id) === 0 ? 0 : Number(id) - one + 100);
  const shift = (snapshot) => snapshot.split(':').map((part) => part && part.split(',').map(relative).join(',')).join(':');
  return {
    two: relative(two),
    snapshots: snapshots.map(shift),
    seen: seen.map(([[xmin, xmax, quantity]]) => [relative(xmin), relative(xmax), Number(quantity)]),
    tuples: tuples.map(([xmin, xmax]) => [relative(xmin), relative(xmax)]),
  };
};

// 목록의 행을 모두 잠가도 새 주문의 저장은 기다리지 않는다.
export const lockListThenRead = async ({ a, b, watch }) => {
  await reset(watch);
  await a.query('BEGIN');
  await a.query(`${LIST} FOR UPDATE`);
  await b.query("SET lock_timeout = '1s'");
  const saved = (await b.run(insertOrder())).code;
  const changed = (await b.run('UPDATE orders SET total_amount = 1 WHERE id = 101')).code;
  await b.query('RESET lock_timeout');
  const [count] = asNumbers(await a.query(TOTAL));
  await a.query('COMMIT');
  return { saved, changed, count };
};

// 문장 하나가 도는 도중에 새 주문이 커밋돼도, 그 문장의 앞뒤 계산은 같은 시점을 본다.
export const commitDuringStatement = async ({ a, b, watch }, one) => {
  await reset(watch);
  await watch.query('SELECT pg_advisory_lock(1)');
  const pending = a.query(`WITH wait AS MATERIALIZED (SELECT pg_advisory_xact_lock(1)), list AS (${one})
    SELECT list.* FROM wait, list`);
  await waitBlocked(b, a.pid, watch.pid);
  await b.query(insertOrder());
  await watch.query('SELECT pg_advisory_unlock(1)');
  return pending;
};
