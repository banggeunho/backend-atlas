import { SHOP, rate, run } from './simulate.mjs';

export const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const B = SHOP.batchAt;
export const WINDOWS = {
  all: [SHOP.warmup, SHOP.requests],
  before: [B - 1_000, B],
  first: [B, B + 1_000],
  second: [B + 1_000, B + 2_000],
  late: [B + 20_000, B + 30_000],
};

const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

// 시드마다의 값과 평균을 함께 돌려준다.
export const summarize = (options) => {
  const runs = SEEDS.map((seed) => run({ ...options, seed }));
  const windows = Object.entries(WINDOWS).map(([name, [from, to]]) => {
    const each = runs.map(({ hits }) => rate(hits, from, to) * 100);
    return [name, { mean: mean(each), min: Math.min(...each), max: Math.max(...each), each }];
  });
  return { ...Object.fromEntries(windows), batchMisses: mean(runs.map((r) => r.batchMisses)) };
};

const print = (label, options) => {
  const { batchMisses, ...windows } = summarize(options);
  const cells = Object.entries(windows).map(([n, w]) => `${n} ${w.mean.toFixed(1)}(${w.min.toFixed(1)}~${w.max.toFixed(1)})`);
  console.log(label.padEnd(16), cells.join('  '), `배치 원본 조회 ${batchMisses.toFixed(0)}`);
};

if (process.argv[1] === import.meta.filename) {
  print('배치 없음 lru', { policy: 'lru' });
  for (const policy of ['lru', 'sampled', 'lfu', 'lfuHalved', 'sieve']) print(`배치 ${policy}`, { policy, batch: 'cache' });
  print('배치 우회 lru', { policy: 'lru', batch: 'bypass' });
  for (const policy of ['lru', 'sampled', 'lfu', 'lfuHalved', 'sieve']) print(`순위 바뀜 ${policy}`, { policy, changeAt: B });
}
