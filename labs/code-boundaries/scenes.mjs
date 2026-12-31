// 규칙 하나를 확인하는 데 손이 닿은 바깥 부품을 센다. 처음 서비스는 모든 일을 한 함수에서 한다.
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/02-boundaries');
const { decide } = await book.evaluate('규칙만 있는 코드', {}, ['decide']).catch(() => ({}));
const { cancel } = await book.evaluate('순서를 맡은 코드', { decide }, ['cancel']).catch(() => ({}));
export { cancel, decide };

export const NOW = new Date('2026-12-30T12:00:00+09:00');
const daysAgo = (n) => new Date(NOW - n * 86_400_000);
export const ORDERS = {
  paid: { id: 'o1', status: 'paid', paid: 13000, shipping: 3000, deliveredAt: null },
  done: { id: 'o1', status: 'delivered', paid: 13000, shipping: 3000, deliveredAt: daysAgo(2) },
  late: { id: 'o1', status: 'delivered', paid: 13000, shipping: 3000, deliveredAt: daysAgo(8) },
};

// 부품을 건드릴 때마다 이름을 적는다.
export function parts(order, { payerDown = false } = {}) {
  const used = new Set(); const calls = []; const queued = [];
  const at = (name, work) => (...args) => { used.add(name); calls.push(name); return work(...args); };
  const t = {
    lockOrder: at('DB', async () => order),
    save: at('DB', async (id, plan) => { calls.push(`저장 ${plan.refund}`); }),
    queueRefund: at('DB', async (id, amount) => { queued.push(amount); }),
  };
  return {
    used, calls, queued,
    now: at('시계', () => NOW),
    tx: async (work) => work(t), ...t,
    refund: at('결제사', async () => { if (payerDown) throw new Error('결제사가 멈춤'); }),
    mail: at('메일', async () => {}),
  };
}

// 처음 서비스: 찾고, 정하고, 환불하고, 저장하고, 알리는 일을 이어서 한다.
export async function cancelAllInOne(id, p) {
  const order = await p.lockOrder(id);
  const now = p.now();
  if (order.status === 'canceled') return { ok: false };
  if (order.status === 'delivered' && now - order.deliveredAt > 7 * 86_400_000) return { ok: false };
  const refund = order.status === 'paid' ? order.paid : order.paid - order.shipping;
  await p.refund(id, refund);
  await p.save(id, { refund });
  await p.mail(id);
  return { ok: true, refund };
}

const list = (used) => [...used].join(', ') || '없음';
export async function T1() {
  const rows = [];
  for (const [label, order] of [['배송 전이면 전액', ORDERS.paid], ['받은 뒤면 배송비를 뺌', ORDERS.done], ['7일이 지나면 안 됨', ORDERS.late]]) {
    const p = parts(order);
    const old = await cancelAllInOne('o1', p);
    const next = decide(order, NOW);
    if (old.ok !== next.ok || old.refund !== next.refund) throw new Error(label);
    rows.push([label, list(p.used), '없음']);
  }
  const p = parts(ORDERS.paid);
  await cancel('o1', p);
  rows.push(['저장과 환불 예약의 순서', '환불 예약이 없음', list(p.used)]);
  return rows;
}
