import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from './book.mjs';
import { virtualClock } from './clock.mjs';
import { limits, planReplace } from './scheduler.mjs';
import { METHODS, simulate } from './scenario.mjs';

test('최소는 올리고 최대는 내린다', () => {
  assert.deepEqual(limits(4, 50, 200), { lower: 2, upper: 8 });
  assert.deepEqual(limits(2, 75, 200), { lower: 2, upper: 4 });
  assert.deepEqual(limits(3, 100, 125), { lower: 3, upper: 3 });
});

test('유예 중인 비정상 태스크는 새로 띄울 까닭이 아니지만, 넘치면 멈출 수 있다', () => {
  const base = { desired: 4, upper: 8, healthy: 0, waiting: 0, unhealthy: 0 };
  assert.equal(planReplace({ ...base, graced: 4 }).start, 0);
  assert.equal(planReplace({ ...base, graced: 4 }).stopUnhealthy, 0);
  assert.equal(planReplace({ ...base, unhealthy: 4, graced: 4 }).stopUnhealthy, 4);
});

test('여유가 있으면 새것을 먼저 띄우고, 없으면 하나씩 멈춘다', () => {
  const none = { start: 0, stopUnhealthy: 0, stopHealthy: 0 };
  assert.deepEqual(planReplace({ desired: 4, upper: 8, healthy: 0, waiting: 0, unhealthy: 4 }), { ...none, start: 4 });
  assert.deepEqual(planReplace({ desired: 4, upper: 4, healthy: 0, waiting: 0, unhealthy: 4 }), { ...none, stopUnhealthy: 1 });
  assert.deepEqual(planReplace({ desired: 4, upper: 8, healthy: 4, waiting: 0, unhealthy: 4 }), { ...none, stopUnhealthy: 4 });
  assert.deepEqual(planReplace({ desired: 4, upper: 8, healthy: 0, waiting: 0, unhealthy: 8 }), { ...none, stopUnhealthy: 4 });
  assert.deepEqual(planReplace({ desired: 4, upper: 8, healthy: 6, waiting: 0, unhealthy: 0 }), { ...none, stopHealthy: 2 });
});

const run = (name, seed, over = {}) => simulate({ clock: virtualClock(), seed, ...METHODS[name], ...over });

// 본문의 시간표와 표에 실은 값. 모형을 고치면 원고도 함께 고친다.
const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const many = (name, over) => Promise.all(SEEDS.map((seed) => run(name, seed, over)));
const range = (list) => [Math.min(...list), Math.max(...list)];
const started = (all) => range(all.map((r) => r.started));
const lasted = (all) => range(all.map((r) => Math.round(r.lastChange)));

test('본문의 시간표: 13초부터 여덟 태스크가 되풀이해 바뀐다', async () => {
  const r = await run('DB까지, 5초마다', 1);
  const rows = [0, 13, 20, 42, 54, 64, 93, 107, 116, 145, 159].map((at) => {
    const s = r.samples.find((x) => x.at === at * 1000);
    return [at, s.healthy, s.unhealthy, s.initial, s.starting, s.stopping];
  });
  assert.deepEqual(rows, [[0, 4, 0, 0, 0, 0], [13, 0, 4, 0, 4, 0], [20, 4, 0, 0, 4, 0], [42, 4, 0, 4, 0, 0], [54, 0, 4, 0, 0, 4],
    [64, 0, 4, 0, 4, 0], [93, 4, 0, 4, 0, 0], [107, 0, 4, 0, 0, 4], [116, 0, 4, 0, 4, 0], [145, 4, 0, 4, 0, 0], [159, 0, 4, 0, 0, 4]]);
  rows.slice(1).forEach(([, ...counts]) => assert.equal(counts.reduce((x, y) => x + y), 8));
  assert.deepEqual([r.started, r.originals, Math.round((100 * r.slowAfter) / r.after)], [48, 4, 53]);
});

test('본문의 비교표: 10초 느려짐', async () => {
  const deep = await many('DB까지, 5초마다');
  assert.deepEqual(started(deep), [48, 48]);
  assert.ok(deep.every((r) => r.lastChange > 550));
  assert.deepEqual(started(await many('DB까지, 30초마다')), [0, 0]);
  const grace = await many('DB까지, 유예 60초');
  assert.deepEqual([started(grace), lasted(grace)], [[5, 14], [86, 202]]);
  assert.deepEqual(started(await many('준비 상태까지')), [0, 0]);
});

test('본문의 비교표: 3분 느려짐', async () => {
  const slowFor = 180_000;
  const deep = await many('DB까지, 5초마다', { slowFor });
  assert.deepEqual([started(deep), lasted(deep)[0]], [[15, 48], 209]);
  const slow = await many('DB까지, 30초마다', { slowFor });
  assert.deepEqual([started(slow), lasted(slow)], [[8, 9], [192, 237]]);
  assert.ok(slow.every((r) => r.originals === 4));
  const grace = await many('DB까지, 유예 60초', { slowFor });
  assert.deepEqual([started(grace), lasted(grace)], [[10, 15], [182, 243]]);
  assert.deepEqual(started(await many('준비 상태까지', { slowFor })), [0, 0]);
});

test('DB에 여유가 있으면 넷이나 다섯만 띄우고 끝난다', async () => {
  for (const over of [{ requestsPerSecond: 20 }, { loadQueries: 50 }])
    assert.ok((await many('DB까지, 5초마다', over)).every((r) => r.started <= 5 && r.lastChange < 100));
});

test('넘치는 정상 태스크를 일찍 멈추면 되풀이하다가 멈춘다', async () => {
  const all = await many('DB까지, 5초마다', { trimEarly: true });
  const last = all.map((r) => r.lastChange).sort((x, y) => x - y);
  assert.deepEqual([last[0], last[100], last[199]], [93, 105, 332]);
});

test('도는 도중에 비정상 기준을 열 번으로 늘리면 많아야 넷이 더 뜨고 멈춘다', async () => {
  for (const raiseAt of [20_000, 60_000, 100_000]) {
    const all = await many('DB까지, 5초마다', { raiseAt, raiseTo: 10 });
    assert.ok(all.every((r) => r.startedAfterRaise <= 4 && r.lastChange < 200));
  }
});

test('준비 상태만 확인하면 교체하지 않는다', async () => {
  for (const slowFor of [10_000, 180_000])
    assert.equal((await run('준비 상태까지', 8, { slowFor })).started, 0);
});

test('비정상 기준을 열 번으로 늘리면 10초 느려짐에는 교체하지 않는다', async () => {
  for (let seed = 1; seed <= 20; seed += 1)
    assert.equal((await run('DB까지, 5초마다', seed, { unhealthyCount: 10 })).started, 0);
});

const get = async (server, path) => (await fetch(`http://127.0.0.1:${server.address().port}${path}`)).status;
const health = (server) => get(server, '/health');

test('본문 코드: 준비 전에는 503, 뒤에는 DB가 멈춰도 200', async () => {
  const pool = { query: async () => {} };
  let finish;
  const app = createApp({ pool, loadProducts: () => new Promise((r) => { finish = r; }), answer: (q, s) => s.end(), exit: assert.fail });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  assert.equal(await health(app.server), 503);
  assert.equal(await get(app.server, '/orders'), 503); // 모두 비정상이면 준비 전에도 요청이 온다
  finish();
  await app.started;
  pool.query = async () => { throw new Error('DB 멈춤'); };
  assert.equal(await health(app.server), 200);
  assert.equal(await get(app.server, '/orders'), 200);
  app.server.close();
});

test('본문 코드: 시작할 때 DB에 닿지 못하면 1로 끝낸다', async () => {
  const codes = [];
  const pool = { query: async () => { throw new Error('비밀번호 틀림'); } };
  const app = createApp({ pool, loadProducts: async () => {}, answer: () => {}, exit: (c) => codes.push(c), log: () => {} });
  await app.started;
  assert.deepEqual(codes, [1]);
});
