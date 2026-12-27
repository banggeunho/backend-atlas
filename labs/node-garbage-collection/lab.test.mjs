import assert from 'node:assert/strict';
import { constants } from 'node:perf_hooks';
import { test } from 'node:test';
import { createCatalog, LISTS } from './catalog.mjs';
import { createGcStats } from './gc-watch.mjs';
import { percentile } from './stats.mjs';
import { parseLine } from './trace.mjs';

test('임시 객체를 줄여도 답은 같다', async () => {
  const catalog = createCatalog(5_000);
  const input = { seed: 3, count: 200, getRate: async () => 0.1 };
  const [copied, less] = await Promise.all([LISTS.copy(catalog, input), LISTS.less(catalog, input)]);
  assert.equal(copied, less);
  assert.equal(JSON.parse(less).length, 200);
  assert.deepEqual(Object.keys(JSON.parse(less)[0]), ['id', 'name', 'image', 'price', 'badge']);
});

test('가비지 컬렉션을 종류마다 나눠 센다', () => {
  const { stats, add, reset } = createGcStats();
  add({ kind: constants.NODE_PERFORMANCE_GC_MINOR, duration: 1 });
  add({ kind: constants.NODE_PERFORMANCE_GC_MINOR, duration: 3 });
  add({ kind: constants.NODE_PERFORMANCE_GC_MAJOR, duration: 9 });
  add({ kind: constants.NODE_PERFORMANCE_GC_INCREMENTAL, duration: 2 });
  assert.deepEqual(stats.scavenge, { count: 2, totalMs: 4, maxMs: 3 });
  assert.deepEqual([stats.markCompact.count, stats.other.count], [1, 1]);
  reset();
  assert.deepEqual([stats.scavenge.count, stats.markCompact.maxMs], [0, 0]);
});

test('--trace-gc의 줄을 읽고, 다른 줄은 건너뛴다', () => {
  const scavenge = '[7:0x7f0]     1234 ms: Scavenge (during sweeping) 120.5 (140.0) -> 118.2 (141.0) MB, pooled: 0.0 MB, 1.20 / 0.00 ms (average mu = 0.9, current mu = 0.9) allocation failure; ';
  const major = '[7:0x7f0]     2234 ms: Mark-Compact 150.0 (170.2) -> 101.3 (160.0) MB, pooled: 2.0 MB, 4.50 / 0.00 ms (+ 3.0 ms in 5 steps) (average mu = 0.9, current mu = 0.9) finalize incremental marking via stack guard; GC in old space requested';
  assert.deepEqual(parseLine(scavenge), { at: 1234, kind: 'Scavenge', before: 120.5, after: 118.2, pause: 1.2 });
  assert.deepEqual(parseLine(major), { at: 2234, kind: 'Mark-Compact', before: 150, after: 101.3, pause: 4.5 });
  const incremental = '[9:0x7f0]     2291 ms: Incremental Mark-Compact 146.4 (165.2) -> 104.5 (131.1) MB, pooled: 10.8 MB, 2.46 / 0.00 ms (+ 33.1 ms in 882 steps since start of marking, biggest step 0.2 ms, walltime since start of marking 55 ms) (average mu = 0.931, current mu = 0.935) finalize incremental marking via task; GC in old space requested';
  assert.deepEqual(parseLine(incremental), { at: 2291, kind: 'Mark-Compact', before: 146.4, after: 104.5, pause: 2.46 });
  assert.equal(parseLine('서버 시작'), null);
});

test('백분위는 순위로 고르고, 빈 값이면 알린다', () => {
  assert.equal(percentile([4, 1, 3, 2], 50), 2);
  assert.throws(() => percentile([], 95), /잰 값이 없음/);
});
