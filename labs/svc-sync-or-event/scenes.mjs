// 주문 하나가 다섯 서비스에 이어질 때, 기다리는 수와 멈춤이 주문에 미치는 일을 본다.
import { exponential, percentile, seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/06-sync-or-event');
const of = (title, names) => book.evaluate(title, { crypto }, names).catch(() => ({}));
export const { place } = await of('주문과 알릴 일을 함께 적기', ['place']);
export const { relay } = await of('적어 둔 것을 보내기', ['relay']);

const [SAVE, ORDERS] = [5, 100_000];
const comma = (n) => n.toLocaleString('en-US');
const ms = (value) => `${Math.round(value)}ms`;
// 서비스마다 1,000번에 두 번 실패하고, 답에 10ms와 평균 20ms의 지수 분포가 걸린다
const waitFor = (count) => {
  const random = seeded(3);
  const took = [];
  let failed = 0;
  for (let i = 0; i < ORDERS; i += 1) {
    let [time, ok] = [SAVE, true];
    for (let k = 0; k < count && ok; k += 1) { time += 10 + exponential(random, 20); ok = random() >= 0.002; }
    if (ok) took.push(time); else failed += 1;
  }
  return { failed, p50: percentile(took, 50), p99: percentile(took, 99) };
};
export const T1 = () => [['다섯을 모두 기다림', 5], ['재고와 결제만 기다림', 2], ['재고만 기다림', 1]].map(([name, count]) => {
  const { failed, p50, p99 } = waitFor(count);
  return [name, `${comma(failed)}건`, ms(p50), ms(p99)];
});

// 한 시간 동안 1초에 10건. 알림은 10분 멈추고, 주문 서버는 알림이 돌아온 뒤 한 번 재시작한다
const [HOUR, PER, DOWN, RESTART] = [3600, 10, [600, 1200], 1801];
export const play = async (way) => {
  const got = new Map(); // 주문 번호 → 알림이 간 때
  const db = { orders: [], outbox: [] };
  let memory = [];
  let failed = 0;
  let now = 0;
  const notify = async ({ order: id }) => {
    if (now >= DOWN[0] && now < DOWN[1]) throw new Error('알림이 멈춤');
    if (!got.has(id)) got.set(id, now);
  };
  for (now = 0; now < HOUR; now += 1) {
    if (now === RESTART) memory = [];
    for (let i = 0; i < PER; i += 1) {
      const order = { id: now * PER + i, at: now };
      if (way === 'outbox') { place(db, order); continue; }
      if (way === 'memory') { db.orders.push(order); memory.push(order); continue; }
      const sent = await notify({ order: order.id }).then(() => true, () => false);
      if (!sent && way === 'wait') { failed += 1; continue; }
      db.orders.push(order);
    }
    // 메모리에 던져 둔 것은 1초 뒤에 한 번씩만 보내 본다
    if (way === 'memory' && now % 2) { for (const { id } of memory) await notify({ order: id }).catch(() => {}); memory = []; }
    if (way === 'outbox') await relay(db.outbox, notify).catch(() => {});
  }
  const lost = db.orders.filter(({ id }) => !got.has(id)).length;
  const late = Math.max(...db.orders.filter(({ id }) => got.has(id)).map(({ id, at }) => got.get(id) - at));
  return { failed, lost, late };
};
export const T2 = async () => {
  const rows = [];
  for (const [name, way] of [['답을 기다리고, 실패하면 주문도 실패', 'wait'], ['실패를 무시하고 주문을 받음', 'ignore'], ['메모리에 던져 두고 나중에 보냄', 'memory'], ['주문과 함께 적고 나중에 보냄', 'outbox']]) {
    const { failed, lost, late } = await play(way);
    rows.push([name, `${comma(failed)}건`, `${comma(lost)}건`, late >= 60 ? `${Math.round(late / 60)}분` : `${late}초`]);
  }
  return rows;
};
