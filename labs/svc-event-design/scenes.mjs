// 정산이 주문의 이벤트를 받아 합계를 낸다. 이벤트에 담는 것만 바꾼다.
import { arrivals, exponential, pickOne, seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/07-event-design');
export const { byChange, byState, byChangeOnce } = await book.evaluate('같은 적립금을 세 방법으로 맞추기', {}, ['byChange', 'byState', 'byChangeOnce']).catch(() => ({}));
const comma = (n) => n.toLocaleString('en-US');

// 한 시간 동안 1초에 하나씩 결제된다. 열에 하나는 평균 2분 뒤에 일부를 환불한다
const timeline = () => {
  const random = seeded(12);
  return arrivals(random, 1, 3600).flatMap((at, id) => {
    const amount = (1 + pickOne(random, 9)) * 10_000;
    const paid = { at, id, type: 'paid', amount };
    if (random() >= 0.1) return [paid];
    return [paid, { at: at + exponential(random, 120), id, type: 'refunded', amount: 5000 }];
  }).sort((a, b) => a.at - b.at);
};
// lag: 이벤트가 닿기까지 걸리는 때. down: 주문 서비스가 멈춘 때
export const settle = ({ carries, lag = 0 }) => {
  const facts = timeline();
  // 주문 서비스에 지금 금액을 묻는다. 그때까지의 환불이 이미 빠져 있다
  const nowAmount = (id, at) => facts.filter((one) => one.id === id && one.at <= at)
    .reduce((sum, one) => sum + (one.type === 'paid' ? one.amount : -one.amount), 0);
  let [asked, total] = [0, 0];
  for (const event of facts) {
    if (event.type === 'refunded') { total -= event.amount; continue; }
    if (carries) { total += event.amount; continue; }
    asked += 1;
    total += nowAmount(event.id, event.at + lag);
  }
  const right = facts.reduce((sum, one) => sum + (one.type === 'paid' ? one.amount : -one.amount), 0);
  return { asked, gap: total - right };
};
export const T1 = () => [['번호만, 바로 닿음', { lag: 0 }], ['번호만, 1분 밀림', { lag: 60 }], ['번호만, 10분 밀림', { lag: 600 }], ['그때의 금액을 담음, 10분 밀림', { carries: true, lag: 600 }]]
  .map(([name, setting]) => { const { asked, gap } = settle(setting); return [name, `${comma(asked)}번`, gap ? `${comma(gap)}원` : '0원']; });

// 적립금이 세 번 바뀐다. 맞는 값은 2,500
export const EVENTS = [{ id: 'e1', seq: 1, change: 1000, balance: 1000 }, { id: 'e2', seq: 2, change: 2000, balance: 3000 }, { id: 'e3', seq: 3, change: -500, balance: 2500 }];
export const ORDERS = [['둘째가 두 번 옴', [0, 1, 1, 2]], ['둘째와 셋째가 바뀜', [0, 2, 1]], ['둘째가 빠짐', [0, 2]], ['마지막이 빠짐', [0, 1]]];
export const start = () => ({ balance: 0, seq: 0, seen: new Set() });
export const T2 = () => ORDERS.map(([name, order]) => [name, ...[byChange, byChangeOnce, byState].map((apply) => {
  const { balance } = order.reduce((mine, i) => apply(mine, EVENTS[i]), start());
  return balance === 2500 ? '맞음' : `틀림 ${comma(balance)}`;
})]);
