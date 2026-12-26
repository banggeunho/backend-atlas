import assert from 'node:assert/strict';
import { test } from 'node:test';
import { choose, createStatus, runCheck } from './failover.mjs';

test('연속 실패가 임계값에 닿아야 비정상이 된다', () => {
  const status = createStatus(3);
  assert.deepEqual([false, false, true, false, false, false].map(status), [true, true, true, true, true, false]);
});

test('회복도 연속 성공이 임계값만큼 필요하다', () => {
  const status = createStatus(2);
  assert.deepEqual([false, false, true, false, true, true].map(status), [true, false, false, false, false, true]);
});

test('장애 조치의 네 가지 경우', () => {
  assert.equal(choose(true, true), 'primary');
  assert.equal(choose(true, false), 'primary');
  assert.equal(choose(false, true), 'secondary');
  assert.equal(choose(false, false), 'primary');
});

test('응답을 받은 뒤 간격만큼 쉬고 다시 확인한다', async () => {
  const calls = [];
  let left = 2;
  await runCheck({
    probe: async () => calls.push('probe') > 0,
    sleep: async (ms) => calls.push(`sleep ${ms}`),
    intervalMs: 50,
    report: (passed) => calls.push(`report ${passed}`),
    alive: () => left-- > 0,
  });
  assert.deepEqual(calls, ['probe', 'report true', 'sleep 50', 'probe', 'report true', 'sleep 50']);
});
