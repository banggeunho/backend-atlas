import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leastOutstanding, random, roundRobin, sticky } from './balancers.mjs';
import { createServer, percentile, simulate } from './simulate.mjs';

const servers = (...inflights) => inflights.map((inflight) => ({ inflight }));
const picks = (pick, list, times) => Array.from({ length: times }, () => pick(list));

test('round robin은 처리 중인 수와 상관없이 차례로 고른다', () => {
  assert.deepEqual(picks(roundRobin(), servers(9, 0, 0), 4), [0, 1, 2, 0]);
});

test('least outstanding은 처리 중인 요청이 가장 적은 서버를 고른다', () => {
  assert.equal(leastOutstanding()(servers(3, 1, 2)), 1);
});

test('처리 중인 수가 같으면 차례로 고른다', () => {
  assert.deepEqual(picks(leastOutstanding(), servers(1, 0, 0), 3), [1, 2, 1]);
});

test('무작위는 난수의 크기로 서버를 고른다', () => {
  assert.equal(random(() => 0.74)()(servers(0, 0, 0, 0)), 2);
});

test('고정하면 서버가 늘어도 처음 고른 서버로 보낸다', () => {
  const pick = sticky(roundRobin());
  const before = pick(servers(0, 0), 'a');
  assert.equal(pick(servers(0, 0, 0, 0), 'b'), 1);
  assert.equal(pick(servers(0, 0, 0, 0), 'a'), before);
});

test('처리 칸이 모두 차면 앞 요청이 끝날 때까지 기다린다', () => {
  const requests = [{ at: 0, work: 100 }, { at: 10, work: 100 }];
  const [first, second] = simulate(requests, [createServer({ workers: 1 })], () => 0);
  assert.deepEqual([first.took, second.took], [100, 190]);
});

test('느린 서버는 같은 일에 더 오래 걸린다', () => {
  const [result] = simulate([{ at: 0, work: 100 }], [createServer({ slowdown: 1.6 })], () => 0);
  assert.deepEqual([result.work, result.took], [100, 160]);
});

test('백분위는 정렬한 값에서 고른다', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 0.99), 5);
});
