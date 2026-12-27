import { DENSE_BYTES, add, addHash, createHll, estimate, merge } from './hll.mjs';
import { createRandom } from './random.mjs';

export const ROUTES = {
  // 요청마다 아무 서버로나 보낸다
  spread: ({ random, servers }) => Math.floor(random() * servers),
  // 같은 손님은 늘 같은 서버로 보낸다
  sticky: ({ visitor, servers }) => visitor % servers,
};
const ID_BYTES = 36;

// 손님마다 요청 1~9건을 고르게 보낸다.
export const oneDay = ({ visitors, servers, seed, route }) => {
  const random = createRandom(seed);
  const exact = Array.from({ length: servers }, () => new Set());
  const requests = [];
  for (let visitor = 0; visitor < visitors; visitor += 1) {
    const count = 1 + Math.floor(random() * 9);
    for (let i = 0; i < count; i += 1) {
      exact[route({ visitor, random, servers })].add(visitor);
      requests.push(visitor);
    }
  }
  return { exact, requests, random, idOf: (visitor) => `${seed}-visitor-${visitor}` };
};

export const summaries = ({ exact, idOf }) => exact.map((seen) => {
  const hll = createHll();
  for (const visitor of seen) add(hll, idOf(visitor));
  return hll;
});

export const compare = (day) => {
  const hlls = summaries(day);
  const perServer = day.exact.map((seen) => seen.size);
  const sum = perServer.reduce((a, b) => a + b);
  return {
    perServer,
    sum,
    union: new Set(day.exact.flatMap((seen) => [...seen])).size,
    merged: estimate(merge(hlls)),
    idBytes: sum * ID_BYTES,
    hllBytes: hlls.length * DENSE_BYTES,
  };
};

// 요청의 1%만 뽑아 센 고유 손님 수에 100을 곱한 값
export const sampledByRequest = ({ requests, random }) =>
  new Set(requests.filter(() => random() < 0.01)).size * 100;
// 해시로 손님의 1%를 골라 센 수에 100을 곱한 값
export const sampledByVisitor = ({ requests, idOf }, pick) =>
  new Set(requests.filter((visitor) => pick(idOf(visitor)))).size * 100;

// 이틀에 20만 명씩 오고 1만 명이 겹치는 일을 되풀이한다. 해시는 고른 난수로 대신한다.
export const twoDays = ({ runs, seed, visitors = 200_000, both = 10_000 }) => {
  const random = createRandom(seed);
  const word = () => Math.floor(random() * 2 ** 32);
  const crowd = (count) => {
    const hll = createHll();
    for (let i = 0; i < count; i += 1) addHash(hll, word(), word());
    return hll;
  };
  return Array.from({ length: runs }, () => {
    const [first, second, shared] = [crowd(visitors - both), crowd(visitors - both), crowd(both)];
    const days = [merge([first, shared]), merge([second, shared])];
    const [a, b] = days.map(estimate);
    return { error: a / visitors - 1, overlap: a + b - estimate(merge(days)) };
  });
};
