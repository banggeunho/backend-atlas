// 10시를 0초로 둔다. 화면의 가격이 언제 바뀌는지와, 끝나는 때에 늦게 도착한 주문을 센다.
import { arrivals, exponential, pickOne, seeded } from '../cap-common/random.mjs';

const [EDGES, MAKE, PRODUCTS] = [20, 0.2, 1200];
const VISITORS = 60_000;

// 화면이 바뀌는 시각을 손님마다 돌려준다. 손님은 -10초부터 20초 사이에 화면을 한 번 본다.
const people = () => {
  const random = seeded(81);
  return Array.from({ length: VISITORS }, () => ({
    at: random() * 30 - 10,
    edge: pickOne(random, EDGES),
    product: pickOne(random, PRODUCTS),
    // 열에 아홉은 1초 안쪽, 하나는 1분까지 틀린 시계다.
    skew: (random() < 0.9 ? 1 : 60) * (random() * 2 - 1),
    trip: { go: 0.02 + exponential(random, 0.05), back: 0.02 + exponential(random, 0.05) },
  }));
};
// CDN이 1초마다 새로 만들고, 만드는 0.2초 동안은 옛것을 준다.
const cached = (changedAt, edge) => {
  const [every, phase] = [1 + MAKE, (edge / EDGES) * (1 + MAKE)];
  return phase + Math.ceil((changedAt - phase) / every) * every + MAKE;
};
const WAYS = {
  batch: ({ edge, product }) => cached((product + 1) / 100, edge),
  rendered: ({ edge }) => cached(0, edge),
  device: ({ skew }) => -skew,
  // 맞춘 시계의 어긋남은 가는 길과 오는 길의 차이의 절반이다.
  synced: ({ trip }) => (trip.go - trip.back) / 2 * -1,
};
export const watch = (way) => {
  const seen = people().map((person) => ({ at: person.at, turns: WAYS[way](person) }));
  return {
    late: seen.filter(({ at, turns }) => at >= 0 && at < turns).length,
    early: seen.filter(({ at, turns }) => at < 0 && at >= turns).length,
    worst: Math.max(...seen.map(({ turns }) => Math.abs(turns))),
  };
};

// 끝나기 전 60초 동안 1초에 400번 누르고, 끝난 뒤에도 옛 화면에서 10초 동안 1초에 40번 누른다.
const pressed = () => {
  const random = seeded(82);
  const before = arrivals(seeded(83), 400, 60).map((at) => at - 60);
  const after = arrivals(seeded(84), 40, 10);
  return [...before, ...after].map((at) => ({ at, came: at + 0.05 + exponential(random, 0.8) }));
};
export const closing = (grace) => {
  const all = pressed();
  return {
    refused: all.filter(({ at, came }) => at < 0 && came >= grace).length,
    passed: all.filter(({ at, came }) => at >= 0 && came < grace).length,
  };
};
