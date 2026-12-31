import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { createChecker } from './check-all.mjs';
import { createGate } from './gate.mjs';
import { mapLimit } from './map-limit.mjs';
import { watchMemory } from './memory.mjs';
import { inChunks } from './methods.mjs';
import { percentile } from './stats.mjs';

const trackRunning = (work) => {
  const seen = { now: 0, max: 0, started: [] };
  const run = async (item, signal) => {
    seen.started.push(item);
    seen.now += 1;
    seen.max = Math.max(seen.max, seen.now);
    try {
      return await work(item, signal);
    } finally {
      seen.now -= 1;
    }
  };
  return { seen, run };
};
const NUMBERS = Array.from({ length: 20 }, (_, i) => i);

test('정한 수까지만 함께 실행하고 결과는 넣은 순서로 돌려준다', async () => {
  const { seen, run } = trackRunning(async (n) => {
    await pause((20 - n) % 5);
    return n * 2;
  });
  assert.deepEqual(await mapLimit(NUMBERS, 3, run), NUMBERS.map((n) => n * 2));
  assert.equal(seen.max, 3);
});

test('하나가 실패하면 새 일을 시작하지 않고, 돌려줄 때 남은 일이 없다', async () => {
  const { seen, run } = trackRunning(async (n, signal) => {
    await pause(n === 2 ? 1 : 50, undefined, { signal });
    if (n === 2) throw new Error('2번 실패');
  });
  await assert.rejects(mapLimit(NUMBERS, 4, run), /2번 실패/);
  assert.deepEqual(seen.started, [0, 1, 2, 3]);
  assert.equal(seen.now, 0);
});

test('취소를 무시하는 일이면 그 일이 끝난 뒤에 오류를 알린다', async () => {
  const { seen, run } = trackRunning(async (n) => {
    if (n === 0) throw new Error('0번 실패');
    await pause(20);
  });
  await assert.rejects(mapLimit(NUMBERS, 3, run), /0번 실패/);
  assert.equal(seen.now, 0);
});

test('work가 바로 던져도 거부로 알린다', async () => {
  const broken = () => {
    throw new Error('바로 실패');
  };
  await assert.rejects(mapLimit(NUMBERS, 2, broken), /바로 실패/);
});

test('바깥 신호가 취소하면 멈추고 그 이유로 거부한다', async () => {
  const outer = new AbortController();
  const { seen, run } = trackRunning((n, signal) => pause(30, n, { signal }));
  const running = mapLimit(NUMBERS, 2, run, outer.signal);
  outer.abort(new Error('사용자가 떠남'));
  await assert.rejects(running, /사용자가 떠남/);
  assert.equal(seen.started.length, 2);
});

test('빈 목록이면 빈 배열이다', async () => {
  assert.deepEqual(await mapLimit([], 3, () => 1), []);
});

test('하나가 실패하거나 늦으면 모아 두고 나머지를 마친다', async () => {
  const fetchOne = async (id, { signal }) => {
    if (id === 1) throw new Error('없는 상품');
    await pause(id === 2 ? 1_000 : 1, undefined, { signal });
    return id * 10;
  };
  const { stocks, failed } = await createChecker({ max: 2, fetchOne, timeoutMs: 20 })([0, 1, 2, 3], new AbortController().signal);
  assert.deepEqual(failed.sort(), [1, 2]);
  assert.deepEqual(stocks, [0, undefined, undefined, 30]);
});

test('부른 쪽이 떠나면 실패로 모으지 않고 전체를 멈춘다', async () => {
  const left = new AbortController();
  let started = 0;
  const fetchOne = async (id, { signal }) => {
    started += 1;
    await pause(1_000, undefined, { signal });
  };
  const running = createChecker({ max: 3, fetchOne })(NUMBERS, left.signal);
  left.abort(new Error('화면을 닫음'));
  await assert.rejects(running);
  assert.equal(started, 3);
});

test('대조를 동시에 두 번 불러도 진행 중인 조회의 합이 max를 넘지 않는다', async () => {
  const { seen, run } = trackRunning(() => pause(5));
  const check = createChecker({ max: 3, fetchOne: run });
  const { signal } = new AbortController();
  const [first, second] = await Promise.allSettled([check(NUMBERS, signal), check(NUMBERS, signal)]);
  assert.equal(first.status, 'fulfilled');
  assert.match(second.reason.message, /이미 대조 중/);
  assert.equal(seen.max, 3);
  assert.equal((await check([1], signal)).failed.length, 0);
});

test('이미 취소된 신호로 부르면 하나도 시작하지 않는다', async () => {
  const { seen, run } = trackRunning(async (n) => n);
  await assert.rejects(mapLimit(NUMBERS, 3, run, AbortSignal.abort(new Error('이미 떠남'))), /이미 떠남/);
  assert.deepEqual(seen.started, []);
});

test('조회가 신호를 무시해도 떠난 뒤에는 새로 시작하지 않는다', async () => {
  const left = new AbortController();
  const { seen, run } = trackRunning(() => pause(10));
  const running = createChecker({ max: 2, fetchOne: run })(NUMBERS, left.signal);
  left.abort(new Error('화면을 닫음'));
  await assert.rejects(running, /화면을 닫음/);
  assert.equal(seen.started.length, 2);
});

test('max가 양의 정수가 아니면 바로 알린다', async () => {
  for (const max of [undefined, 0, -1, 1.5, NaN, '3']) await assert.rejects(mapLimit(NUMBERS, max, () => 1), /1 이상의 정수/, String(max));
});

test('묶음은 앞 묶음이 모두 끝나야 다음을 시작한다', async () => {
  const { seen, run } = trackRunning(async (n) => {
    await pause(1);
    return n;
  });
  assert.deepEqual(await inChunks(NUMBERS, 6, run), NUMBERS);
  assert.equal(seen.max, 6);
});

test('상대 서버의 처리 능력을 넘으면 온 순서대로 기다린다', async () => {
  const gate = createGate(1);
  const order = [];
  await gate.enter();
  const second = gate.enter().then(() => order.push('둘째'));
  const third = gate.enter().then(() => order.push('셋째'));
  gate.leave();
  await second;
  assert.deepEqual(order, ['둘째']);
  gate.leave();
  await third;
  assert.deepEqual(order, ['둘째', '셋째']);
});

test('메모리는 가장 많이 늘어난 양을 남긴다', () => {
  const MIB = 1024 * 1024;
  const values = [1, 5].map((n) => ({ rss: n * MIB, heapUsed: n * MIB, external: 0 }));
  const memory = watchMemory({ read: () => values.shift() });
  assert.deepEqual(memory.stop(), { rss: 4, heapUsed: 4, external: 0, rssPeak: 5, heapPeak: 5, heapFirst: 1 });
});

test('백분위는 순위로 고르고, 빈 값이면 알린다', () => {
  assert.equal(percentile([4, 1, 3, 2], 50), 2);
  assert.throws(() => percentile([], 95), /잰 값이 없음/);
});
