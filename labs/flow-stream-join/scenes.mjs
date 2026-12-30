// 주문과 결제가 따로 도착할 때 얼마나 기다리는지에 따라 짝을 찾은 결제와 들고 있던 상태를 센다. 늦음의 분포는 정한 값이다.
import { exponential, n, seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/08-stream-join');
const COUNT = 10_000;
const make = () => {
  const random = seeded(5);
  const events = [];
  for (let id = 0; id < COUNT; id += 1) {
    const at = random() * 1440;
    const paid = at + exponential(random, 3) + (random() < 0.05 ? random() * 600 : 0);
    // 토픽이 달라 도착이 엇갈린다. 주문 쪽이 밀리면 결제가 먼저 온다
    const orderDelay = random() < 0.06 ? exponential(random, 15) : exponential(random, 0.1);
    events.push({ kind: 'order', id, arrive: at + orderDelay }, { kind: 'payment', id, arrive: paid + exponential(random, 0.1) });
  }
  return events.sort((a, b) => a.arrive - b.arrive);
};
const run = async (wait, keepEarly = true) => {
  const { joinEvent } = await book.evaluate('먼저 온 쪽을 들고 기다리기', {}, ['joinEvent']);
  const held = new Map();
  let [matched, most] = [0, 0];
  const line = [];
  let front = 0;
  for (const event of make()) {
    while (front < line.length && line[front].until <= event.arrive) { const { key, until } = line[front]; if (held.get(key)?.until === until) held.delete(key); front += 1; }
    if (!keepEarly && event.kind === 'payment' && !held.has(event.id)) continue;
    const pair = joinEvent(held, event, wait);
    if (pair) matched += 1;
    else line.push({ key: event.id, until: event.arrive + wait });
    most = Math.max(most, held.size);
  }
  return [`${n(matched)}건`, `${n(COUNT - matched)}건`, `${n(most)}개`];
};
export const T1 = async () => [
  ['먼저 온 결제는 버림, 주문은 하루', ...await run(1440, false)],
  ['둘 다 1분', ...await run(1)], ['둘 다 10분', ...await run(10)], ['둘 다 한 시간', ...await run(60)], ['둘 다 하루', ...await run(1440)],
];
