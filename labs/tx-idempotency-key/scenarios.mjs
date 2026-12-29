// 같은 멱등키를 가진 요청 둘을 연결 둘로 재현한다. 상대가 기다리는 것을 확인한 뒤 다음 문장을 보내므로 결과가 늘 같다.
import { waitFor } from '../pg-common/pg.mjs';

export const CUSTOMER = 42;
export const KEY = 'k-7f3a';
export const FIRST = 900001;
export const SECOND = 900002;
export const RC = 'BEGIN ISOLATION LEVEL READ COMMITTED';
export const RR = 'BEGIN ISOLATION LEVEL REPEATABLE READ';

const TARGET = `customer_id = ${CUSTOMER} AND idem_key = '${KEY}'`;
export const FIND = `SELECT order_id FROM order_request WHERE ${TARGET}`;
export const plain = (order) => `INSERT INTO order_request (customer_id, idem_key, order_id) VALUES (${CUSTOMER}, '${KEY}', ${order})`;
export const nothing = (order) => `${plain(order)} ON CONFLICT (customer_id, idem_key) DO NOTHING RETURNING order_id`;
export const select = (order) => `${plain(order)} ON CONFLICT (customer_id, idem_key) DO SELECT RETURNING order_id`;
export const saveOrder = (order) => `INSERT INTO orders VALUES (${order}, ${CUSTOMER}, now(), now(), 1, 30000, 'pending', 'ORD-${order}')`;

export const reset = async (watch) => {
  await watch.query('DELETE FROM order_request');
  await watch.query('DELETE FROM orders WHERE id > 900000');
};

export const left = async (watch) => {
  const [[keys, orders]] = await watch.query(`SELECT (SELECT count(*) FROM order_request),
    (SELECT coalesce(string_agg(id::text, ',' ORDER BY id), '') FROM orders WHERE id > 900000)`);
  return { keys: Number(keys), orders: orders.split(',').filter(Boolean).map(Number) };
};

export const waitingState = (watch, session) => waitFor(async () => {
  const [row] = await watch.query(`SELECT state, wait_event_type, wait_event, pg_blocking_pids(pid)
    FROM pg_stat_activity WHERE pid = ${session.pid} AND wait_event_type = 'Lock'`);
  return row && { state: row[0], type: row[1], event: row[2], blockers: row[3] };
}, '락을 기다리는 상태');

// 둘 다 조회한 뒤에 차례로 저장한다. 제약이 없던 때의 코드다.
export const checkThenInsert = async ({ a, b, watch }, begin = RC) => {
  await a.query(begin);
  await b.query(begin);
  const seen = [(await a.query(FIND)).length, (await b.query(FIND)).length];
  const save = async (session, order) => {
    const { code } = await session.run(plain(order));
    if (code !== '00000') return (await session.query('ROLLBACK'), code);
    await session.query(saveOrder(order));
    return (await session.run('COMMIT')).code;
  };
  const codes = [await save(a, FIRST), await save(b, SECOND)];
  return { seen, codes, ...(await left(watch)) };
};

const finishSecond = async (b, { code, rows }) => {
  if (code !== '00000') return { after: (await b.run(FIND)).code };
  if (rows.length || code !== '00000') return { after: 'saved' };
  return { after: (await b.query(FIND)).map(([id]) => Number(id)) };
};

// 첫째가 키와 주문을 저장하고 아직 끝내지 않았을 때 둘째가 같은 키를 넣는다. end는 첫째를 끝내는 일이다.
export const insertWhileOpen = async ({ a, b, watch }, { begin = RC, statement = nothing, end = () => a.query('COMMIT') }) => {
  await a.query(begin);
  await a.query(statement === select ? nothing(FIRST) : statement(FIRST));
  await a.query(saveOrder(FIRST));
  await b.query(begin);
  const second = b.run(statement(SECOND));
  const waiting = await waitingState(watch, b);
  await end();
  const result = await second;
  const saved = result.code === '00000' && (statement === plain || result.rows[0]?.[0] === String(SECOND));
  const { after } = saved ? { after: 'saved' } : await finishSecond(b, result);
  if (saved) await b.query(saveOrder(SECOND));
  await b.query(result.code === '00000' ? 'COMMIT' : 'ROLLBACK');
  return { blockedByFirst: waiting.blockers === `{${a.pid}}`, waiting, code: result.code, message: result.message, rows: result.rows.length, saved, after, ...(await left(watch)) };
};

// 둘째가 첫째를 기다리게 한 뒤 첫째를 커밋하고, 둘째의 결과를 돌려준다. 앞뒤 준비는 부르는 쪽이 한다.
export const commitWhileWaiting = async ({ a, b, watch }, first, second) => {
  await a.query('BEGIN');
  await a.query(first);
  const waitingFor = b.run(second);
  await waitingState(watch, b);
  await a.query('COMMIT');
  return waitingFor;
};

// 23505를 받고 저장점으로 되돌아간 뒤 같은 트랜잭션과 새 트랜잭션에서 조회한다.
export const recover = async (on, begin) => {
  await on.b.query(begin);
  await on.b.query('SAVEPOINT before_key');
  const { code } = await commitWhileWaiting(on, plain(FIRST), plain(SECOND));
  const broken = (await on.b.run(FIND)).code;
  await on.b.query('ROLLBACK TO SAVEPOINT before_key');
  const same = (await on.b.query(FIND)).flat();
  await on.b.query('ROLLBACK');
  return { code, broken, same, fresh: (await on.b.query(FIND)).flat() };
};

// 키를 나중에 넣고, 0줄을 확인하지 않은 채 커밋한다.
export const orderFirst = async (on) => {
  await on.b.query(RC);
  await on.b.query(saveOrder(SECOND));
  const { rows } = await commitWhileWaiting(on, `${nothing(FIRST)}; ${saveOrder(FIRST)}`, nothing(SECOND));
  await on.b.query('COMMIT');
  return { rows: rows.length, ...(await left(on.watch)) };
};
