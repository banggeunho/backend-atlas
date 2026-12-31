// 시험의 조건만 바꿔 같은 서비스를 돌린다.
import { arrivals, exponential, percentile, pickOne, seeded } from '../cap-common/random.mjs';
import { run } from '../cap-common/queue.mjs';

const PRODUCTS = 100_000;
const CACHE = 5_000; // 가장 오래 쓰지 않은 것부터 버린다
// 인기 순위에 반비례해 고르는 표
const table = (() => {
  let sum = 0;
  return Array.from({ length: PRODUCTS }, (_, i) => (sum += 1 / (i + 1) ** 0.8));
})();
const popular = (random) => {
  const aim = random() * table.at(-1);
  let [low, high] = [0, table.length - 1];
  while (low < high) { const mid = (low + high) >> 1; if (table[mid] < aim) low = mid + 1; else high = mid; }
  return low;
};
export const KEYS = {
  one: () => 0,
  few: (random) => pickOne(random, 1_000),
  popular,
  even: (random) => pickOne(random, PRODUCTS),
};

// 캐시에 있으면 DB를 부르지 않는다. 같은 상품을 거의 동시에 불러도 DB에는 한 번만 간다고 본다. DB는 CPU 4개, 조회 하나에 평균 20ms(초당 200건)
export const rehearse = (keys, { rate = 400, seconds = 300 } = {}) => {
  const random = seeded(8);
  const cache = new Map();
  let hits = 0;
  const times = [];
  let total = 0;
  for (const at of arrivals(random, rate, seconds)) {
    const key = KEYS[keys](random);
    total += 1;
    if (cache.has(key)) { hits += 1; cache.delete(key); } else { times.push(at); if (cache.size >= CACHE) cache.delete(cache.keys().next().value); }
    cache.set(key, true);
  }
  const { done } = run([{ count: 4, work: () => exponential(random, 0.02) }], { times });
  const waits = [...done.map((one) => one.total * 1000), ...Array(hits).fill(1)];
  return { hit: hits / total, perSecond: times.length / seconds, p99: percentile(waits, 99) };
};

// 한 단계씩 올린다. 단계마다 빈 줄에서 30초씩 따로 돌린다. 서버의 CPU는 10개, 요청 하나에 평균 20ms(초당 500건)
export const stairs = (rates) => rates.map((rate) => {
  const random = seeded(rate);
  const { done } = run([{ count: 10, work: () => exponential(random, 0.02) }], { times: arrivals(random, rate, 30) });
  const totals = done.map((one) => one.total * 1000);
  return { rate, came: done.length / 30, perSecond: done.filter((one) => one.end <= 30).length / 30, failed: 0, p50: percentile(totals, 50), p99: percentile(totals, 99) };
});

// 오래 돌려야 보이는 것. 1분마다 남은 연결 수를 셈해 빈 줄에서 따로 돌린다. 요청 2만 건마다 연결 하나를 돌려주지 않는다. 연결 20개, 쥐는 시간 평균 30ms, 초당 200건
export const soak = (minutes, { rate = 200, seats = 20, leakEvery = 20_000 } = {}) => Array.from({ length: minutes }, (_, minute) => {
  const leaked = Math.floor(rate * 60 * minute / leakEvery);
  const left = Math.max(0, seats - leaked);
  if (!left) return { minute, left, p99: Infinity };
  const random = seeded(minute + 1);
  const { done } = run([{ count: left, work: () => exponential(random, 0.03) }], { times: arrivals(random, rate, 60) });
  return { minute, left, p99: percentile(done.map((one) => one.total * 1000), 99) };
});
