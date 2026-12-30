// 여러 곳에 흩어진 CDN 앞에 손님이 몰리는 모형. 시각의 단위는 초다.
import { arrivals, pickOne, seeded } from '../cap-common/random.mjs';
import { makeClock } from '../rel-common/clock.mjs';

const [EDGES, MAKE, SECONDS] = [20, 0.2, 60];
const partOf = (rule, name) => Number(rule.match(new RegExp(`${name}=(\\d+)`))?.[1] ?? 0);

// rule은 Cache-Control이다. 화면 하나를 1초에 rate번 부른다. merge면 같은 곳에서 온 요청을 하나로 합친다.
export const visit = ({ rule, rate = 10_000, merge = true }) => {
  const [fresh, stale] = rule.includes('no-store') ? [0, 0] : [partOf(rule, 's-maxage'), partOf(rule, 'stale-while-revalidate')];
  const clock = makeClock();
  const random = seeded(71);
  const edges = Array.from({ length: EDGES }, () => ({ madeAt: -Infinity, making: 0, doneAt: 0 }));
  let [origin, waited, total] = [0, 0, 0];
  const make = (edge) => {
    origin += 1;
    edge.making += 1;
    edge.doneAt = clock.now() + MAKE;
    clock.after(MAKE, () => { edge.making -= 1; edge.madeAt = clock.now(); });
  };
  const ask = () => {
    const edge = edges[pickOne(random, EDGES)];
    const age = clock.now() - edge.madeAt;
    total += 1;
    if (fresh && age <= fresh) return;
    const old = fresh > 0 && age <= fresh + stale;
    if (!old) waited += 1;
    if (!(fresh && merge && edge.making)) make(edge);
  };
  arrivals(seeded(72), rate, SECONDS).forEach((at) => clock.at(at, ask));
  clock.run();
  return { total, origin, waited };
};

// 재고가 stock개이고 1초에 sold개씩 팔린다. 화면은 ttl초 묵은 답을 보고, 있다고 보이면 누른다.
export const pressAfterSoldOut = ({ ttl, stock = 3000, sold = 400, visitors = 2000 }) => {
  const [random, endAt] = [seeded(73), stock / sold];
  const edges = Array.from({ length: EDGES }, () => -random() * ttl);
  const seenAt = (at, edge) => (ttl === 0 ? at : edges[edge] + Math.floor((at - edges[edge]) / ttl) * ttl);
  return arrivals(seeded(74), visitors, 60).filter((at) => at >= endAt && seenAt(at, pickOne(random, EDGES)) < endAt).length;
};
