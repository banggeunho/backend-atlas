// 네 갈래로 들어오는 주문에서 한 갈래가 조용할 때, 진행 기준을 정하는 방법에 따라 닫힌 창과 놓친 주문을 센다.
import { exponential, n, seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/06-idle');
const HOUR = 60;
const NOW = 18 * HOUR;
const [QUIET_FROM, QUIET_TO] = [14 * HOUR + 20, 16 * HOUR + 30];
const make = (kind) => {
  const random = seeded(11);
  const events = [];
  for (const source of [0, 1, 2, 3]) for (let at = exponential(random, 1); at < NOW; at += exponential(random, 1)) events.push({ source, at, arrive: at });
  const inside = (event) => event.source === 3 && event.at >= QUIET_FROM && event.at < QUIET_TO;
  if (kind === '주문이 없음') return events.filter((event) => !inside(event) && !(event.source === 3 && event.at >= QUIET_TO)).sort((a, b) => a.arrive - b.arrive);
  return events.map((event) => (inside(event) ? { ...event, arrive: QUIET_TO + (event.at - QUIET_FROM) / 100 } : event)).sort((a, b) => a.arrive - b.arrive);
};
/** 1분마다 진행 기준을 구해 끝난 창을 닫고, 이미 닫힌 창의 주문이 오면 놓친 것으로 센다 */
const run = async (way, kind) => {
  const { progress } = await book.evaluate('네 갈래의 진행 기준', {}, ['progress']);
  const sources = [0, 1, 2, 3].map(() => ({ seen: 0, heard: 0 }));
  const events = make(kind);
  let [index, mark, missed] = [0, 0, 0];
  for (let now = 1; now <= NOW; now += 1) {
    for (; index < events.length && events[index].arrive <= now; index += 1) {
      const event = events[index];
      if (Math.floor(event.at / HOUR) * HOUR + HOUR <= mark) missed += 1;
      const source = sources[event.source];
      source.seen = Math.max(source.seen, event.at);
      source.heard = now;
    }
    // 심장 박동: 살아 있는 갈래는 주문이 없어도 지금까지 없었다고 알린다. 끊긴 갈래는 알리지 못한다
    const cut = kind === '연결이 끊김' && now >= QUIET_FROM && now < QUIET_TO + 2;
    if (way === '심장 박동' && !cut) sources[3].seen = Math.max(sources[3].seen, now - 1);
    if (way === '심장 박동' && !cut) sources[3].heard = now;
    mark = Math.max(mark, progress(sources, now, way === '조용하면 뺌' ? 5 : Infinity));
  }
  return { closed: Math.floor(mark / HOUR), missed };
};
export const T1 = async () => {
  const rows = [];
  for (const [label, way] of [['가장 느린 갈래를 따름', '기다림'], ['5분 조용하면 뺌', '조용하면 뺌'], ['심장 박동을 받음', '심장 박동']]) {
    const [quiet, cut] = [await run(way, '주문이 없음'), await run(way, '연결이 끊김')];
    rows.push([label, `${quiet.closed}시까지`, `${n(cut.missed)}건`]);
  }
  return rows;
};
