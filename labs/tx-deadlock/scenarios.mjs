// 트랜잭션 둘을 두 단계로 겹친다. 앞 단계가 끝났거나 기다리는 것을 확인한 뒤 다음 문장을 보낸다.
import { waitFor } from '../pg-common/pg.mjs';

export const decrease = (id) => `UPDATE stock SET quantity = quantity - 1 WHERE product_id = ${id} AND quantity >= 1`;
export const lock = (strength) => `SELECT id FROM product WHERE id = 7 ${strength}`;
export const PRICE = 'UPDATE product SET price = price + 1 WHERE id = 7';
let itemId = 910000;
export const item = () => `INSERT INTO order_item VALUES (${itemId += 1}, 1, 7, 1, 1000)`;

const waitingRow = async (watch, session) => {
  const [row] = await watch.query(`SELECT array_to_string(pg_blocking_pids(pid), ',')
    FROM pg_stat_activity WHERE pid = ${session.pid} AND wait_event_type = 'Lock'`);
  return row && row[0].split(',');
};
export const waiting = (watch, session) => waitFor(() => waitingRow(watch, session), '락을 기다리는 상태');

// 문장을 보내고, 끝났거나 락을 기다릴 때까지 본다.
const send = async (watch, session, sql) => {
  const step = { session };
  step.done = session.run(sql).then((r) => { step.result = r; });
  step.blockers = await waitFor(async () => (step.result ? [] : waitingRow(watch, session)), sql);
  return step;
};
const DEADLOCK = '40P01';
const failed = (step) => step.result && step.result.code !== '00000';

// 두 트랜잭션이 저마다 문장 둘을 보낸다. 결과 코드, 한 번이라도 기다렸는지, 동시에 서로 기다렸는지를 돌려준다.
export const cross = async ({ a, b, watch }, [a1, a2], [b1, b2]) => {
  await a.query('BEGIN');
  await b.query('BEGIN');
  await a.query(a1);
  const first = await send(watch, b, b1);
  if (first.blockers.length) return finishInLine({ a, b }, a2, first, b2);
  const left = await send(watch, a, a2);
  const right = await send(watch, b, b2);
  const mutual = left.blockers.join() === b.pid && right.blockers.join() === a.pid;
  const steps = [left, right];
  await waitFor(() => steps.some((x) => x.result), '한쪽이 끝남');
  const ended = steps.find(failed) ?? steps.find((x) => x.result);
  await ended.session.query(failed(ended) ? 'ROLLBACK' : 'COMMIT');
  await Promise.all(steps.map((x) => x.done));
  for (const x of steps.filter((s) => s !== ended)) await x.session.query(failed(x) ? 'ROLLBACK' : 'COMMIT');
  const error = steps.map((x) => x.result).find((r) => r.code !== '00000');
  return { codes: steps.map((x) => x.result.code), waited: steps.some((x) => x.blockers.length), mutual, error };
};

const finishInLine = async ({ a, b }, a2, first, b2) => {
  const left = await a.run(a2);
  await a.query('COMMIT');
  await first.done;
  const right = await b.run(b2);
  await b.query('COMMIT');
  return { codes: [left.code, right.code], waited: true, mutual: false };
};

export const outcome = ({ codes }) => {
  const errors = codes.filter((c) => c !== '00000');
  if (!errors.length) return '둘 다 성공';
  return errors.length === 1 && errors[0] === DEADLOCK ? '하나가 40P01' : errors.join();
};

// 문장이 7번과 8번 가운데 무엇을 먼저 잠그는지 본다. 하나를 쥐고 문장을 멈춘 뒤 다른 하나가 이미 잠겼는지 확인한다.
export const firstLocked = async ({ a, b, c, watch }, sql, table = 'stock') => {
  const holding = [];
  for (const [held, other] of [[7, 8], [8, 7]]) {
    await c.query('BEGIN');
    await c.query(`SELECT 1 FROM ${table} WHERE product_id = ${held} FOR UPDATE`);
    await a.query('BEGIN');
    const sent = a.query(sql);
    await waiting(watch, a);
    const probe = await b.run(`SELECT 1 FROM ${table} WHERE product_id = ${other} FOR UPDATE NOWAIT`);
    if (probe.code === '55P03') holding.push(other);
    await c.query('ROLLBACK');
    await sent;
    await a.query('ROLLBACK');
  }
  return holding;
};
