import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { Overloaded, createGate } from './gate.mjs';

const later = (ms) => Date.now() + ms;

test('동시 실행 수를 넘지 않는다', async () => {
  const gate = createGate({ limit: 2, maxQueue: 10, needMs: 0 });
  let now = 0;
  let max = 0;
  const work = async () => {
    now += 1;
    max = Math.max(max, now);
    await sleep(10);
    now -= 1;
  };
  await Promise.all(Array.from({ length: 6 }, () => gate(later(1000), work)));
  assert.equal(max, 2);
});

test('대기열이 차면 일을 시작하지 않고 거절한다', async () => {
  const gate = createGate({ limit: 1, maxQueue: 1, needMs: 0 });
  let ran = 0;
  const work = async () => { ran += 1; await sleep(10); };
  const jobs = [1, 2, 3].map(() => gate(later(1000), work));
  await assert.rejects(jobs[2], Overloaded);
  await Promise.all(jobs.slice(0, 2));
  assert.equal(ran, 2);
});

test('남은 시간이 모자란 일은 건너뛰고 다음 일을 한다', async () => {
  const gate = createGate({ limit: 1, maxQueue: 10, needMs: 50 });
  const first = gate(later(1000), () => sleep(40));
  const expired = gate(later(60), () => assert.fail('실행되면 안 됨'));
  const last = gate(later(1000), async () => 'done');
  await assert.rejects(expired, Overloaded);
  await first;
  assert.equal(await last, 'done');
});

test('일이 실패하거나 바로 예외를 던져도 자리를 돌려준다', async () => {
  const gate = createGate({ limit: 1, maxQueue: 10, needMs: 0 });
  await assert.rejects(gate(later(1000), async () => { throw new Error('db'); }), /db/);
  await assert.rejects(gate(later(1000), () => { throw new Error('sync'); }), /sync/);
  assert.equal(await gate(later(1000), async () => 'ok'), 'ok');
});

test('줄에 쌓인 5만 건이 한꺼번에 만료돼도 모두 거절한다', async () => {
  const gate = createGate({ limit: 1, maxQueue: Infinity, needMs: 0 });
  let release;
  const first = gate(later(60_000), () => new Promise((ok) => { release = ok; }));
  const jobs = Array.from({ length: 50_000 }, () => gate(later(-1), () => assert.fail('실행되면 안 됨')));
  assert.deepEqual(gate.load(), { running: 1, waiting: 50_000 });
  const settled = Promise.allSettled(jobs);
  release();
  await first;
  assert.ok((await settled).every((r) => r.reason instanceof Overloaded));
  assert.deepEqual(gate.load(), { running: 0, waiting: 0 });
});

test('처리가 느려지면 줄에서 늦어진 일은 시작하지 않는다', async () => {
  const gate = createGate({ limit: 1, maxQueue: 10, needMs: 45 });
  let ran = 0;
  const slow = async () => { ran += 1; await sleep(45); };
  const results = await Promise.allSettled(Array.from({ length: 5 }, () => gate(later(115), slow)));
  assert.ok(ran < 5);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, ran);
});
