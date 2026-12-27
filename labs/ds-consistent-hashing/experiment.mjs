import { copiesOf } from './copies.mjs';
import { addOwner, busiestShare, loadsOf, byModulo, byRendezvous, byRing, bySlot, evenOwners, movedShare } from './placement.mjs';

export const KEYS = 100_000;
export const SEEDS = Array.from({ length: 100 }, (_, i) => i + 1);
const keysOf = (seed) => Array.from({ length: KEYS }, (_, i) => `${seed}:product:${i}`);

// 이어진 번호와 견줄, 규칙 없는 열두 글자의 키
const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const randomKeysOf = (seed) => {
  let state = seed * 0x9e3779b9;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
  return Array.from({ length: KEYS }, () => Array.from({ length: 12 }, () => LETTERS[next() % LETTERS.length]).join(''));
};

const four = evenOwners(4);
const five = addOwner(four);
const METHODS = {
  mod: (n) => byModulo(n),
  ring1: (n, seed) => byRing(n, 1, seed),
  ring32: (n, seed) => byRing(n, 32, seed),
  ring256: (n, seed) => byRing(n, 256, seed),
  slot: (n) => bySlot(n === 4 ? four : five),
  slotRandom: (n) => bySlot(n === 4 ? four : five),
};
const KEYS_FOR = { slotRandom: randomKeysOf };

const summary = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    min: sorted[0],
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    max: sorted.at(-1),
  };
};

// 4대에서 5대로 늘릴 때 옮겨진 키의 비율과, 늘린 뒤 가장 많은 키를 맡은 서버의 몫
export const compare = (seeds = SEEDS) => {
  const rows = Object.fromEntries(Object.keys(METHODS).map((m) => [m, { moved: [], busiest: [] }]));
  for (const seed of seeds) {
    const numbered = keysOf(seed);
    for (const [method, place] of Object.entries(METHODS)) {
      const keys = KEYS_FOR[method]?.(seed) ?? numbered;
      const after = place(5, seed);
      rows[method].moved.push(movedShare(keys, place(4, seed), after));
      rows[method].busiest.push(busiestShare(keys, after));
    }
  }
  return Object.fromEntries(
    Object.entries(rows).map(([m, r]) => [m, { moved: summary(r.moved), busiest: summary(r.busiest) }]),
  );
};

// 나머지 연산에서 고리로 바꾸는 것만으로, 서버 수가 그대로여도 옮겨지는 키
export const switchCost = (servers, seed) => {
  const ring = byRing(servers, 256, seed);
  const numberOf = (name) => Number(name.split('-').at(-1));
  return movedShare(keysOf(seed), byModulo(servers), (key) => numberOf(ring(key)));
};

export const rendezvous = (seed = 1) => {
  const keys = keysOf(seed).slice(0, 20_000);
  return {
    moved: movedShare(keys, byRendezvous(4, seed), byRendezvous(5, seed)),
    busiest: busiestShare(keys, byRendezvous(5, seed)),
  };
};

// 서버 수를 늘려도 가상 노드가 256개일 때, 가장 바쁜 서버는 평균의 몇 배인가
export const overAverage = (servers, seeds) => summary(
  seeds.map((seed) => busiestShare(keysOf(seed), byRing(servers, 256, seed)) * servers),
);
// 다섯 대 중 한 대가 빠진 뒤 가장 바쁜 서버의 몫. 빠지는 것은 마지막 서버다.
export const afterLoss = (seeds) => summary(seeds.map((seed) => busiestShare(keysOf(seed), byRing(4, 256, seed))));

// 한 상품이 요청의 일부를 혼자 받을 때. 나머지 요청은 다른 상품에 고르게 퍼진다.
export const HOT_SHARE = 0.3;
const HOT = 'product:58';
const NAMES = {
  one: () => [HOT],
  five: () => Array.from({ length: 5 }, (_, i) => `${HOT}:copy${i}`),
  perServer: (place, servers) => {
    const { found, missing } = copiesOf(HOT, place, servers);
    if (missing.length) throw new Error(`복제본이 없는 서버: ${missing}`);
    return [...found.values()];
  },
};
export const hotKey = ({ servers, spots, names = 'one', share = HOT_SHARE, seed }) => {
  const place = byRing(servers, spots, seed);
  const counts = loadsOf(keysOf(seed), place);
  const loads = new Map([...counts].map(([name, count]) => [name, (count / KEYS) * (1 - share)]));
  const stored = NAMES[names](place, [...counts.keys()]);
  for (const name of stored) loads.set(place(name), loads.get(place(name)) + share / stored.length);
  return { keys: Math.max(...counts.values()) / KEYS, requests: Math.max(...loads.values()) };
};
const HOT_SEEDS = SEEDS.slice(0, 30);
const runHot = (options, seeds = HOT_SEEDS) => {
  const got = seeds.map((seed) => hotKey({ ...options, seed }));
  return { keys: summary(got.map((g) => g.keys)), requests: summary(got.map((g) => g.requests)) };
};
export const hotTable = () => ({
  base: runHot({ servers: 5, spots: 256 }),
  moreSpots: runHot({ servers: 5, spots: 1024 }),
  moreServers: runHot({ servers: 10, spots: 256 }),
  five: runHot({ servers: 5, spots: 256, names: 'five' }),
  perServer: runHot({ servers: 5, spots: 256, names: 'perServer' }),
});
// 인기 키의 비율마다 다섯 대와 열 대에서 가장 바쁜 서버가 받는 요청의 몫
export const hotShares = (shares) => shares.map((share) => [5, 10].map((servers) => runHot({ servers, spots: 256, share }).requests.mean));
