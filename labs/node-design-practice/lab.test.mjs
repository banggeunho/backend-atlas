import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockedWaitMs, cpusNeeded, lastWaitSeconds, pixelsMiB } from './estimate.mjs';
import { createConverter } from './photo.mjs';
import { createPool } from './pool.mjs';
import { createStore } from './queue.mjs';
import { countBy, percentile } from './stats.mjs';

const FILE = new URL('./test-worker.mjs', import.meta.url);

test('사진을 세 크기로 줄인다', () => {
  const convert = createConverter(1);
  assert.deepEqual(convert({ id: 1, width: 4_000, height: 3_000 }).sizes, [2_000 * 1_500, 800 * 600, 333 * 250]);
});

test('준비한 워커에만 일을 주고, 줄이 차면 바로 거절한다', async (t) => {
  const pool = createPool({ file: FILE, size: 1, maxWaiting: 1 });
  t.after(pool.close);
  assert.equal(pool.isReady(), false);
  const first = pool.run({ double: 1 });
  await assert.rejects(pool.run({ double: 2 }), /줄이 가득 참/);
  assert.equal(await first, 2);
  assert.equal(pool.isReady(), true);
});

test('워커가 죽으면 맡은 일만 실패하고 새 워커가 잇는다', async (t) => {
  const pool = createPool({ file: FILE, size: 1 });
  t.after(pool.close);
  await pool.run({ double: 1 });
  const crashed = pool.run({ crash: true });
  const next = pool.run({ double: 4 });
  await assert.rejects(crashed, /일부러 죽음/);
  assert.equal(await next, 8);
});

test('죽은 워커를 새로 띄워 준비될 때까지는 준비 상태가 아니다', async (t) => {
  const pool = createPool({ file: FILE, size: 1 });
  t.after(pool.close);
  await pool.run({ double: 1 });
  assert.equal(pool.isReady(), true);
  await assert.rejects(pool.run({ crash: true }), /일부러 죽음/);
  assert.equal(pool.isReady(), false);
  await pool.run({ double: 1 });
  assert.equal(pool.isReady(), true);
});

test('큐는 끝났다는 말이 없으면 정한 시간 뒤에 같은 일을 다시 내준다', () => {
  let now = 0;
  const store = createStore(() => now, 1_000);
  store.add(['7']);
  assert.deepEqual(store.take(), { key: 1, path: ['7'] });
  assert.equal(store.take(), undefined);
  now = 1_000;
  assert.equal(store.take().key, 1);
  store.done(1);
  store.done(1);
  assert.deepEqual(store.counts(), { left: 0, finished: 1 });
});

test('본문의 어림 계산', () => {
  assert.equal(cpusNeeded(50, 4), 0.2);
  assert.equal(cpusNeeded(1, 200), 0.2);
  assert.equal(cpusNeeded(20, 200), 4);
  assert.equal(Math.round(pixelsMiB(4_000, 3_000)), 46);
  assert.equal(Math.round(pixelsMiB(12_000, 12_000)), 549);
  const event = { rate: 20, seconds: 600, cpuMs: 200 };
  assert.deepEqual([1, 2, 3, 4].map((converters) => lastWaitSeconds({ ...event, converters })), [1_800, 600, 200, 0]);
  assert.equal(blockedWaitMs({ blockMs: 200, everyMs: 1_000, dbMs: 50, percent: 95 }), 175);
});

test('백분위와 개수', () => {
  assert.equal(percentile([4, 1, 3, 2], 50), 2);
  assert.throws(() => percentile([], 95), /잰 값이 없음/);
  assert.deepEqual(countBy([200, 503, 200], (status) => status), { 200: 2, 503: 1 });
});
