// 하루 주문 1만 건이 늦게 도착할 때, 시간 창을 얼마나 기다렸다 닫는지에 따라 놓치는 주문을 센다. 늦음의 분포는 정한 값이다.
import { clock, lateOrders, n } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/05-event-time');
const COUNT = 10_000;
const HOUR = 60;
const load = () => book.evaluate('창에 넣을지 정하기', { HOUR }, ['addEvent']);

const count = async (wait) => {
  const { addEvent } = await load();
  const state = { windows: new Map(), seen: -Infinity };
  const missed = lateOrders(COUNT).filter((event) => !addEvent(state, event, wait)).length;
  return { missed, state };
};
export const T1 = async () => {
  const rows = [];
  for (const [label, wait] of [['1분', 1], ['10분', 10], ['두 시간', 120], ['열여덟 시간', 1080]]) {
    const { missed } = await count(wait);
    rows.push([label, `${wait >= 540 ? '다음 날 ' : ''}${clock(15 * HOUR + wait)}`, `${n(missed)}건`]);
  }
  return rows;
};
const YESTERDAY = (at) => at < 1440;
export const T2 = () => {
  const orders = lateOrders(COUNT);
  const replayed = orders.map((order) => ({ ...order, arrive: order.arrive + 3 * 1440 }));
  const by = (key, list) => `${n(list.filter((order) => YESTERDAY(order[key])).length)}건`;
  return [['도착한 때', by('arrive', orders), by('arrive', replayed)], ['일어난 때', by('at', orders), by('at', replayed)]];
};
export const total = async () => { const { missed, state } = await count(120); return missed + [...state.windows.values()].reduce((sum, one) => sum + one, 0); };
