import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import http from 'node:http';
import { test } from 'node:test';
import { call } from './call.mjs';
import { hashPassword } from './hash.mjs';
import { createLimit, readLimit } from './limit.mjs';
import { percentile } from './stats.mjs';

const hold = () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  return { gate, release };
};

test('정한 수만 실행하고 나머지는 맡긴 순서로 기다린다', async () => {
  const limit = createLimit(2);
  const started = [];
  const gates = Array.from({ length: 4 }, hold);
  const jobs = gates.map(({ gate }, i) => limit.run(() => (started.push(i), gate)));
  await new Promise(setImmediate);
  assert.deepEqual(started, [0, 1]);
  assert.equal(limit.waiting(), 2);
  gates[1].release();
  await jobs[1];
  await new Promise(setImmediate);
  assert.deepEqual(started, [0, 1, 2]);
  gates.forEach(({ release }) => release());
  await Promise.all(jobs);
  assert.deepEqual(started, [0, 1, 2, 3]);
  assert.equal(limit.waiting(), 0);
});

test('실패해도 자리를 돌려준다', async () => {
  const limit = createLimit(1);
  await assert.rejects(limit.run(() => Promise.reject(new Error('실패'))), /실패/);
  await assert.rejects(limit.run(() => { throw new Error('바로 실패'); }), /바로 실패/);
  assert.equal(await limit.run(() => 'ok'), 'ok');
});

test('줄이 가득 차면 거절하고, 거절은 자리를 차지하지 않는다', async () => {
  const limit = createLimit(1, 1);
  const { gate, release } = hold();
  const jobs = [limit.run(() => gate), limit.run(() => 'second')];
  await assert.rejects(limit.run(() => 'third'), /가득/);
  release('first');
  assert.deepEqual(await Promise.all(jobs), ['first', 'second']);
  assert.equal(await limit.run(() => 'later'), 'later');
});

test('동시 해시 수가 1 이상의 정수가 아니면 시작할 때 멈춘다', () => {
  assert.equal(readLimit('4'), 4);
  for (const value of [undefined, '', '0', '-1', '1.5', 'abc']) assert.throws(() => readLimit(value), /HASH_LIMIT/, String(value));
});

const withServer = async (respond, work) => {
  const server = http.createServer(respond);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await work({ host: '127.0.0.1', port: server.address().port, agent: false });
  } finally {
    server.closeAllConnections();
    server.close();
  }
};

test('200으로 답한 호출만 성공으로 센다', async () => {
  await withServer((_, response) => response.end('ok'), async (to) => assert.equal(await call(to), 'ok'));
  await withServer((_, response) => response.writeHead(500).end(), (to) => assert.rejects(call(to), /500/));
});

test('답이 없으면 제한 시간 뒤에 timeout으로 센다', async () => {
  await withServer(() => {}, async (to) => assert.equal(await call({ ...to, signal: AbortSignal.timeout(50) }), 'timeout'));
});

test('풀이 해시로 차면 파일 작업이 기다린다', async () => {
  const hashes = Array.from({ length: 4 }, hashPassword);
  const startedAt = performance.now();
  await stat('.');
  assert.ok(performance.now() - startedAt > 10);
  await Promise.all(hashes);
});

test('백분위수는 정렬한 자리의 값이다', () => {
  assert.equal(percentile(Array.from({ length: 100 }, (_, i) => 100 - i), 95), 95);
});
