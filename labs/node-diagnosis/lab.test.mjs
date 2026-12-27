import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseThread } from './evidence.mjs';
import { createPool } from './pool.mjs';
import { createStages } from './stages.mjs';
import { createRandom, nextGapMs, percentile } from './stats.mjs';

test('percentile은 빠른 순서로 센다', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 50), 3);
  assert.equal(percentile([], 95), null);
});
test('같은 씨앗은 같은 도착 간격을 만들고 평균은 요청량에 맞는다', () => {
  const gaps = (seed) => { const r = createRandom(seed); return Array.from({ length: 5_000 }, () => nextGapMs(40, r)); };
  assert.deepEqual(gaps(7), gaps(7));
  assert.ok(Math.abs(gaps(7).reduce((a, b) => a + b) / 5_000 - 25) < 2);
});
test('풀은 모자라면 온 순서대로 기다리게 하고, 일이 실패해도 연결을 돌려받는다', async () => {
  const pool = createPool({ max: 1, connect: () => 'a' });
  const order = [];
  const first = await pool.acquire();
  const jobs = [1, 2].map((n) => pool.use(async () => { order.push(n); if (n === 1) throw new Error('실패'); }));
  assert.equal(pool.waitingCount(), 2);
  pool.release(first);
  assert.deepEqual((await Promise.allSettled(jobs)).map((r) => r.status), ['rejected', 'fulfilled']);
  assert.deepEqual(order, [1, 2]);
  assert.equal(pool.usedCount(), 0);
});
test('스레드 이름에 괄호와 공백이 있어도 CPU 시간을 읽는다', () => {
  const text = `12 (a (b) c) S ${Array.from({ length: 10 }, () => 0).join(' ')} 30 20 0 0`;
  assert.deepEqual(parseThread(text), { name: 'a (b) c', cpuMs: 500 });
});
test('실패한 구간도 걸린 시간과 함께 남고, 꺼내면 새로 센다', async () => {
  let clock = 0;
  const { timed, take } = createStages(() => clock);
  await timed('query', async () => { clock += 10; });
  await assert.rejects(timed('query', async () => { clock += 5_000; throw new Error('실패'); }));
  assert.deepEqual(take(), { query: { p95: 5_000, failed: 1 } });
  assert.deepEqual(take(), {});
});
