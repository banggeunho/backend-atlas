import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createPool } from './pool.mjs';
import { createShutdown } from './shutdown.mjs';
import { createHttpStop, RETURNED, startConsumer, startSchedule } from './sources.mjs';
import { createTracker } from './tracker.mjs';

const never = new Promise(() => {});
const setup = (options) => {
  const logs = [];
  const codes = [];
  const shutdown = createShutdown({ sources: [], tracker: createTracker(), shared: [], limitMs: 50, log: (l) => logs.push(l), exit: (c) => codes.push(c), ...options });
  return { shutdown, logs, codes };
};

test('진행 중인 일을 세고, 도중에 더해진 일까지 기다린다', async () => {
  const tracker = createTracker();
  const [a, b] = [Promise.withResolvers(), Promise.withResolvers()];
  tracker.track('가', async () => { await a.promise; tracker.track('나', () => b.promise); });
  assert.deepEqual(tracker.left(), ['가']);
  let idle = false;
  const waiting = tracker.idle().then(() => (idle = true));
  a.resolve();
  await new Promise(setImmediate);
  assert.deepEqual([tracker.left(), idle], [['나'], false]);
  b.resolve();
  await waiting;
  assert.deepEqual(tracker.left(), []);
});
test('바로 던지는 일도 실패로 돌려주고 목록에서 뺀다', async () => {
  const tracker = createTracker();
  await assert.rejects(tracker.track('가', () => { throw new Error('실패'); }), /실패/);
  assert.deepEqual(tracker.left(), []);
});
test('새 일이 들어오는 곳을 모두 닫은 뒤 함께 쓰는 자원을 닫는다', async () => {
  const order = [];
  const slow = Promise.withResolvers();
  const { shutdown, codes } = setup({ limitMs: 1_000, sources: [async () => { await slow.promise; order.push('큐'); }, () => order.push('HTTP')], shared: [() => order.push('풀')] });
  const done = shutdown();
  shutdown();
  await new Promise(setImmediate);
  assert.deepEqual(order, ['HTTP']);
  slow.resolve();
  await done;
  assert.deepEqual([order, codes], [['HTTP', '큐', '풀'], [0]]);
});
test('응답한 뒤에 남긴 일도 끝난 다음에 풀을 닫는다', async () => {
  const order = [];
  const tracker = createTracker();
  const later = Promise.withResolvers();
  const lastRequest = async () => { await new Promise(setImmediate); tracker.track('안내 메일', async () => { await later.promise; order.push('메일'); }); };
  const { shutdown } = setup({ tracker, limitMs: 1_000, sources: [lastRequest], shared: [() => order.push('풀')] });
  const done = shutdown();
  setTimeout(later.resolve, 10);
  await done;
  assert.deepEqual(order, ['메일', '풀']);
});
test('새 일을 하나라도 막지 못하면 나머지를 막고 하던 일을 기다리되, 풀은 닫지 않고 1로 끝낸다', async () => {
  const order = [];
  const tracker = createTracker();
  tracker.track('작업', async () => { await new Promise(setImmediate); order.push('작업'); });
  const { shutdown, logs, codes } = setup({ tracker, limitMs: 1_000, sources: [() => { throw new Error('이미 닫힘'); }, () => order.push('큐')], shared: [() => order.push('풀')] });
  await shutdown();
  assert.deepEqual([order, codes, logs], [['큐', '작업'], [1], ['닫지 못함: 이미 닫힘']]);
});
test('풀을 닫지 못하면 1로 끝낸다', async () => {
  const { shutdown, codes } = setup({ shared: [async () => { throw new Error('연결 끊김'); }] });
  await shutdown();
  assert.deepEqual(codes, [1]);
});
test('큐에 돌려준 작업에는 확인을 보내지 않는다', async () => {
  const jobs = [{ id: 1 }, { id: 2 }];
  const acked = [];
  const receive = ({ signal }) => jobs.length ? Promise.resolve(jobs.shift()) : new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const stop = startConsumer({ tracker: createTracker(), queue: { receive, ack: async (job) => acked.push(job.id) }, size: 1, onError: assert.fail, handle: async (job) => (job.id === 1 ? RETURNED : undefined) });
  while (!acked.length) await new Promise(setImmediate);
  await stop();
  assert.deepEqual(acked, [2]);
});
test('처리 중인 작업은 이름으로 남은 일에 보인다', async () => {
  const tracker = createTracker();
  const slow = Promise.withResolvers();
  const stop = startConsumer({ tracker, queue: { receive: async () => ({ id: 7 }), ack: async () => {} }, size: 1, onError: assert.fail, handle: () => slow.promise });
  await new Promise(setImmediate);
  assert.deepEqual(tracker.left(), ['작업 7']);
  const stopped = stop();
  slow.resolve();
  await stopped;
});
test('제한 시간이 지나면 남은 일을 적고 1로 끝낸다', async () => {
  const tracker = createTracker();
  tracker.track('작업 7', () => never);
  const { shutdown, logs, codes } = setup({ tracker });
  await shutdown();
  assert.deepEqual([codes, logs], [[1], ['제한 시간 초과, 남은 일: 작업 7']]);
});
test('소비자는 받던 일을 마치고 확인까지 보낸 뒤 멈춘다', async () => {
  const jobs = [{ id: 1 }];
  const acked = [];
  const slow = Promise.withResolvers();
  const receive = ({ signal }) => jobs.length ? Promise.resolve(jobs.shift()) : new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const errors = [];
  const stop = startConsumer({ tracker: createTracker(), queue: { receive, ack: async (job) => acked.push(job.id) }, handle: () => slow.promise, size: 2, onError: (e) => errors.push(e) });
  await new Promise(setImmediate);
  const stopped = stop();
  assert.deepEqual(acked, []);
  slow.resolve();
  await stopped;
  assert.deepEqual([acked, errors], [[1], []]);
});
test('취소할 때 자기 오류를 던지는 큐라도 멈추는 것은 실패로 알리지 않고, 평소의 받기 실패는 알린다', async () => {
  let calls = 0;
  const waiting = Promise.withResolvers();
  const receive = ({ signal }) => {
    if ((calls += 1) === 1) return Promise.reject(new Error('연결 끊김'));
    waiting.resolve();
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('소비자 닫힘'))));
  };
  const errors = [];
  const stop = startConsumer({ tracker: createTracker(), queue: { receive }, size: 1, retryMs: 1, onError: (e) => errors.push(e.message) });
  await waiting.promise;
  await stop();
  assert.deepEqual(errors, ['연결 끊김']);
});
test('실패한 뒤 쉬는 중이라도 종료 신호를 받으면 바로 멈춘다', { timeout: 1_000 }, async () => {
  const failed = Promise.withResolvers();
  const stop = startConsumer({ tracker: createTracker(), queue: { receive: async () => ({ id: 1 }) }, size: 1, retryMs: 60_000, handle: async () => { throw new Error('재고 없음'); }, onError: failed.resolve });
  await failed.promise;
  await stop();
});
test('멈추는 도중에 실패한 작업도 알린다', async () => {
  const slow = Promise.withResolvers();
  const errors = [];
  const stop = startConsumer({ tracker: createTracker(), queue: { receive: async () => ({ id: 1 }) }, handle: () => slow.promise, size: 1, onError: (e) => errors.push(e.message) });
  await new Promise(setImmediate);
  const stopped = stop();
  slow.reject(new Error('저장 실패'));
  await stopped;
  assert.deepEqual(errors, ['저장 실패']);
});
test('작업이 실패하면 확인을 보내지 않고 다음을 받는다', async () => {
  const jobs = [{ id: 1 }, { id: 2 }];
  const acked = [];
  const done = Promise.withResolvers();
  const receive = ({ signal }) => jobs.length ? Promise.resolve(jobs.shift()) : new Promise((_, reject) => { done.resolve(); signal.addEventListener('abort', () => reject(signal.reason)); });
  const errors = [];
  const stop = startConsumer({ tracker: createTracker(), queue: { receive, ack: async (job) => acked.push(job.id) }, size: 1, retryMs: 1, onError: (e) => errors.push(e.message),
    handle: async (job) => { if (job.id === 1) throw new Error('재고 없음'); } });
  await done.promise;
  await stop();
  assert.deepEqual([acked, errors], [[2], ['재고 없음']]);
});
test('예약 작업은 멈춘 뒤 다시 시작하지 않는다', async () => {
  const slow = Promise.withResolvers();
  const started = Promise.withResolvers();
  let runs = 0;
  const stop = startSchedule({ everyMs: 5, tracker: createTracker(), onError: () => {}, job: () => { runs += 1; started.resolve(); return slow.promise; } });
  await started.promise;
  stop();
  const seen = runs;
  await new Promise((resolve) => setTimeout(resolve, 20));
  slow.resolve();
  assert.equal(runs, seen);
});
test('풀은 빌려 간 연결이 돌아온 뒤 닫히고, 그 뒤의 조회를 거절한다. 줄에서 기다리던 조회는 답을 받지 못한다', async () => {
  const pool = createPool({ max: 1, send: async (text) => text });
  const client = await pool.connect();
  let answered = false;
  pool.query('줄').then(() => (answered = true));
  let ended = false;
  const ending = pool.end().then(() => (ended = true));
  await assert.rejects(pool.query('새것'), /after calling end/);
  assert.equal(ended, false);
  client.release(); client.release();
  await ending;
  await new Promise(setImmediate);
  assert.equal(answered, false);
});
test('열려 있는 풀은 돌아온 연결을 줄에서 기다리던 조회에 준다', async () => {
  const pool = createPool({ max: 1, send: async (text) => text });
  const client = await pool.connect();
  const waiting = pool.query('줄');
  client.release();
  assert.equal(await waiting, '줄');
});
test('HTTP는 하던 응답을 마치고 닫힌다', async () => {
  const slow = Promise.withResolvers();
  const server = createServer(async (_, response) => { await slow.promise; response.end('ok'); });
  const stop = createHttpStop(server);
  await once(server.listen(0), 'listening');
  const asked = once(get({ port: server.address().port }), 'response');
  await once(server, 'request');
  const stopped = stop();
  slow.resolve();
  const [response] = await asked;
  assert.equal(response.headers.connection, 'close');
  response.resume();
  await stopped;
  await assert.rejects(stop(), /not running/i);
});
