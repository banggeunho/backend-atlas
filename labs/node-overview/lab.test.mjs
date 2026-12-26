import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startEvidence } from './evidence.mjs';
import { startMetrics } from './metrics.mjs';
import { keepRunning, pause, percentile, sendEvery } from './stats.mjs';

test('백분위수는 정렬한 자리의 값이다', () => {
  const values = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.equal(percentile(values, 95), 95);
  assert.equal(percentile([3], 95), 3);
  assert.throws(() => percentile([], 95), /잰 값이 없음/);
});

test('앞 요청이 끝나지 않아도 정한 간격으로 보낸다', async () => {
  let clock = 0;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const running = sendEvery({ intervalMs: 10, durationMs: 30, send: () => gate, now: () => clock, wait: async (ms) => void (clock += ms) });
  release('done');
  assert.deepEqual(await running, ['done', 'done', 'done']);
});

test('멈추라고 하면 하던 일을 마치고 끝낸다', async () => {
  let count = 0;
  const stop = keepRunning(async () => {
    await pause(1);
    count += 1;
  });
  await pause(20);
  await stop();
  const last = count;
  await pause(10);
  assert.ok(last > 0);
  assert.equal(count, last);
});

const block = (ms) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};

test('풀 확인을 기다리는 사이에 막힌 시간도 다음 기록에 남는다', async () => {
  const records = [];
  const blockOnce = async () => {
    if (records.length > 0) return 0;
    await pause(20);
    block(300);
    await pause(20);
    return 0;
  };
  const stop = startMetrics({ intervalMs: 500, record: (metrics) => records.push(metrics), check: blockOnce });
  await pause(1_300);
  stop();
  assert.ok(records.length >= 2, `${records.length}`);
  assert.ok(records[1].delayMs > 250, `${records[1].delayMs}`);
});

test('지운 바로 다음에 막히면 지연에는 없고 이용률에만 남는다', async () => {
  const records = [];
  const blockOnce = async () => (records.length === 0 ? block(300) : undefined);
  const stop = startMetrics({ intervalMs: 500, record: (metrics) => records.push(metrics), check: blockOnce });
  await pause(1_300);
  stop();
  assert.ok(records[1].delayMs < 150, `${records[1].delayMs}`);
  assert.ok(records[1].loopUse > 0.5, `${records[1].loopUse}`);
});

test('메인 스레드를 붙잡으면 루프 지연과 이용률이 늘어난다', async () => {
  const finish = startEvidence();
  await pause(120);
  block(200);
  await pause(80);
  const evidence = finish();
  assert.ok(evidence.loopDelayMs > 150, `${evidence.loopDelayMs}`);
  assert.ok(evidence.loopPercent > 30 && evidence.loopPercent < 90, `${evidence.loopPercent}`);
});
