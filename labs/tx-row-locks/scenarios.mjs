// 상품 7번 행에서 만나는 문장들을 연결 여럿으로 재현한다. 상대가 락을 기다리는 것을 확인한 뒤 다음 문장을 보낸다.
import { waitFor } from '../pg-common/pg.mjs';

export const lock = (strength, id = 7) => `SELECT id FROM product WHERE id = ${id} ${strength}`;
export const PRICE = 'UPDATE product SET price = price + 1 WHERE id = 7';
export const READ = 'SELECT price FROM product WHERE id = 7';
let itemId = 910000;
export const item = (product = 7, order = 1, quantity = 1) =>
  `INSERT INTO order_item VALUES (${itemId += 1}, ${order}, ${product}, ${quantity}, 1000)`;

const waitingRow = async (watch, session) => {
  const [row] = await watch.query(`SELECT wait_event, array_to_string(pg_blocking_pids(pid), ',')
    FROM pg_stat_activity WHERE pid = ${session.pid} AND wait_event_type = 'Lock'`);
  return row && { event: row[0], blockers: row[1].split(',') };
};
export const waiting = (watch, session) => waitFor(() => waitingRow(watch, session), '락을 기다리는 상태');

// 첫째가 트랜잭션을 연 채 둘째가 같은 상품으로 문장을 보낸다. 둘째가 끝나거나 락을 기다릴 때까지 본 뒤 첫째를 끝낸다.
export const overlap = async ({ a, b, watch }, first, second, end = 'COMMIT') => {
  await a.query('BEGIN');
  await a.query(first);
  await b.query('BEGIN');
  let result;
  const sent = b.run(second).then((r) => { result = r; });
  const seen = await waitFor(async () => (result ? { passed: true } : waitingRow(watch, b)), second);
  await a.query(end);
  await sent;
  await b.query('ROLLBACK');
  return { ...seen, waited: !seen.passed, byFirst: seen.blockers?.join() === a.pid, code: result.code, message: result.message };
};

export const label = ({ waited, code }) => (code !== '00000' && !waited ? code : waited ? '기다림' : '지나감');

export const BOUGHT = `SELECT coalesce(sum(i.quantity), 0) FROM order_item i JOIN orders o ON o.id = i.order_id
  WHERE o.customer_id = 42 AND i.product_id = 7 AND o.status <> 'cancelled' AND NOT o.is_subscription`;

// 한도 2개인 상품을 같은 회원의 주문 둘이 2개씩 산다. 센 수와 끝난 뒤의 합계를 돌려준다.
export const limitedOrders = async ({ a, b, watch }, strength, level = 'READ COMMITTED') => {
  const begin = `BEGIN ISOLATION LEVEL ${level}`;
  await a.query(begin);
  await a.query(lock(strength));
  await b.query(begin);
  let locked = false;
  const second = b.query(lock(strength)).then(() => { locked = true; });
  await waitFor(async () => locked || waitingRow(watch, b), '둘째가 잠그거나 기다림');
  const waited = !locked;
  const buy = async (session, order) => {
    const count = Number(await session.value(BOUGHT));
    if (count + 2 <= 2) await session.query(item(7, order, 2));
    return count;
  };
  if (waited) {
    const first = await buy(a, 800001);
    await a.query('COMMIT');
    await second;
    const next = await buy(b, 800002);
    await b.query('COMMIT');
    return { waited, seen: [first, next], total: Number(await watch.value(BOUGHT)) };
  }
  const seen = [Number(await a.value(BOUGHT)), Number(await b.value(BOUGHT))];
  await a.query(item(7, 800001, 2));
  await b.query(item(7, 800002, 2));
  await a.query('COMMIT');
  await b.query('COMMIT');
  return { waited, seen, total: Number(await watch.value(BOUGHT)) };
};

// 첫째가 쥔 행을 나머지가 차례로 기다리게 한 뒤 첫째를 끝낸다. 지나간 순서를 돌려준다.
export const queue = async ({ watch }, [holder, ...others], sql) => {
  await holder.query('BEGIN');
  await holder.query(sql);
  const passed = [];
  const seen = [];
  const all = [];
  for (const session of others) {
    await session.query('BEGIN');
    all.push(session.query(sql).then(async () => { passed.push(session.pid); await session.query('COMMIT'); }));
    seen.push(await waiting(watch, session));
  }
  await holder.query('COMMIT');
  await Promise.all(all);
  return { seen, passed };
};
