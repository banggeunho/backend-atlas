import assert from 'node:assert/strict';
import test from 'node:test';
import { virtualClock } from '../containers-health-checks/clock.mjs';
import { createPreparation } from './book.mjs';
import { METHODS, simulate } from './model.mjs';
import { connections, firstStep, holding, planDeploy } from './plan.mjs';

test('첫 걸음: 최소는 올리고 최대는 내린다', () => {
  const starts = (n, min, max) => { const s = firstStep(n, min, max); return [s.start, s.stop]; };
  assert.deepEqual(starts(4, 100, 200), [4, 0]);
  assert.deepEqual(starts(4, 100, 150), [2, 0]);
  assert.deepEqual(starts(4, 100, 125), [1, 0]);
  assert.deepEqual(starts(4, 50, 100), [0, 2]);
  assert.deepEqual([2, 3, 4, 10].map((n) => firstStep(n, 100, 125).start), [0, 0, 1, 2]);
  assert.equal(firstStep(3, 100, 125).stuck, true);
});

test('빠지는 중인 태스크도 최대에 넣으면 그만큼 덜 띄운다', () => {
  const now = { desired: 4, lower: 4, upper: 5, old: 3, fresh: 1, healthy: 4 };
  assert.equal(planDeploy({ ...now, stopping: 1 }).start, 0);
  assert.equal(planDeploy({ ...now, stopping: 0 }).start, 1);
});

test('연결 수는 함께 살아 있는 태스크 수로 센다', () => {
  assert.deepEqual([4, 5, 6, 8].map((tasks) => connections({ tasks, pool: 15 })), [60, 75, 90, 120]);
});

const run = (name, over = {}) => simulate({ clock: virtualClock(), seed: 23, ...METHODS[name], ...over });
const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const many = async (name, over) => {
  const all = [];
  for (const seed of SEEDS) {
    const { samples, requests, ...summary } = await run(name, { ...over, seed });
    all.push(summary);
  }
  return all;
};
const range = (list) => [Math.min(...list), Math.max(...list)];

// 아래 값은 본문의 시간표와 표에 실렸다. 모형을 고치면 원고도 함께 고친다.
test('본문의 시간표', async () => {
  const r = await run('100/200, 바로 등록');
  assert.deepEqual([r.seconds, r.peak, r.failed], [195, 97, 868]);
  const rows = [60, 70, 100, 120, 130, 140, 150, 160, 190].map((at) => {
    const s = r.samples.find((x) => x.at >= at * 1000);
    const from = 30_000 + at * 1000;
    const sent = r.requests.filter((q) => q.at >= from && q.at < from + 10_000);
    const took = sent.filter((q) => q.status === 200).map((q) => q.took).sort((x, y) => x - y);
    const failed = sent.filter((q) => q.status !== 200).length;
    return [at, s.oldServing, s.newServing, s.alive - s.oldServing - s.newServing, s.connections,
      Math.round((100 * failed) / sent.length), Math.round(took[Math.floor(took.length * 0.95)] / 10) / 100];
  });
  assert.deepEqual(rows, [[60, 4, 0, 4, 60, 0, 0.17], [70, 3, 1, 4, 75, 0, 0.16], [100, 3, 1, 4, 75, 0, 0.02], [120, 3, 1, 4, 75, 0, 3.12],
    [130, 1, 3, 3, 90, 11, 10.54], [140, 0, 4, 3, 97, 16, 9.8], [150, 0, 4, 3, 97, 9, 0.47], [160, 0, 4, 3, 97, 0, 0.16], [190, 0, 4, 1, 67, 0, 0.02]]);
});

const TABLE = {
  '100/200, 바로 등록': { seconds: [180, 202], peak: [97, 97], failed: [342, 1458], p99: [0.3, 16.8] },
  '100/200, 준비 뒤 등록': { seconds: [242, 328], peak: [97, 97], failed: [0, 0], p99: [0, 0], restarts: [1, 3] },
  '100/125, 바로 등록': { seconds: [479, 526], peak: [71, 75], failed: [0, 0], p99: [0.2, 0.2] },
  '100/125, 준비 뒤 등록': { seconds: [495, 535], peak: [75, 75], failed: [0, 0], p99: [0, 0] },
  '50/100, 준비 뒤 등록': { seconds: [300, 336], peak: [60, 60], failed: [0, 0], p99: [32.2, 40] },
};
for (const [name, want] of Object.entries(TABLE))
  test(`본문의 비교표: ${name}`, async () => {
    const all = await many(name);
    assert.ok(all.every((r) => r.seconds !== null));
    const got = Object.fromEntries(Object.keys(want).map((k) => [k, range(all.map((r) => (k === 'p99' ? Math.round(r.p99 / 100) / 10 : r[k])))]));
    assert.deepEqual(got, want);
  });

test('연결을 쥔 채 기다리면 200번에 두 번 배포가 끝나지 않는다', async () => {
  const all = await many('100/200, 준비 뒤 등록', { onRefused: 'retry' });
  assert.equal(all.filter((r) => r.seconds === null).length, 2);
});

test('겹치는 태스크 계산은 모형의 연결 수보다 작지 않다', async () => {
  const over = { countStopping: false, connectionLimit: 1000, requestsPerSecond: 60 };
  for (const [launch, expected] of [[60, 90], [30, 105], [10, 120]]) {
    const limit = 15 * holding({ desired: 4, maxPercent: 125, drain: 60, fastestLaunch: launch * 0.9 });
    assert.equal(limit, expected);
    for (let seed = 1; seed <= 40; seed += 1)
      assert.ok((await run('100/125, 준비 뒤 등록', { ...over, launch: launch * 1000, seed })).peak <= limit);
  }
});

test('비정상이 된 대상은 다섯 번 잇달아 성공해야 정상이 된다', async () => {
  const slow = { maxPercent: 125, loadCost: 5000, loadQueries: 30 }; // 준비에 50초가 걸려 그사이 비정상이 된다
  const once = await run('100/125, 준비 뒤 등록', { ...slow, healthyCount: 1 });
  const five = await run('100/125, 준비 뒤 등록', slow);
  assert.ok(five.seconds - once.seconds > 4 * 30);
});

// 실제 타이머처럼 8ms 단위로만 깨어나는 시계
const coarseClock = () => {
  const clock = virtualClock();
  return { ...clock, after: (ms, fn) => clock.after(Math.max(8, Math.ceil(ms / 8) * 8), fn) };
};

test('타이머가 거칠어도 정한 만큼 요청을 보낸다', async () => {
  const r = await simulate({ clock: coarseClock(), seed: 4 });
  assert.ok(Math.abs(r.perSecond / 240 - 1) < 0.05, `초당 ${r.perSecond}`);
});

const fakePool = (limit) => {
  const seen = { open: 0, released: 0 };
  const connect = async () => {
    if (seen.open >= limit) throw new Error('53300');
    seen.open += 1;
    return { release: () => { seen.released += 1; } };
  };
  return Object.assign(seen, { connect });
};

test('본문 코드: 연결을 모두 맺고 상품을 읽은 뒤에 준비된다', async () => {
  const pool = fakePool(97);
  let finish;
  const state = createPreparation({ pool, size: 15, loadPopularProducts: () => new Promise((r) => { finish = r; }), exit: assert.fail });
  await new Promise(setImmediate);
  assert.deepEqual([pool.open, pool.released, state.ready], [15, 15, false]);
  finish();
  await state.started;
  assert.equal(state.ready, true);
});

test('본문 코드: 연결이 모자라면 얻은 것을 돌려주고 1로 끝낸다', async () => {
  const pool = fakePool(7);
  const codes = [];
  const state = createPreparation({ pool, size: 15, loadPopularProducts: assert.fail, exit: (c) => codes.push(c), log: () => {} });
  await state.started;
  assert.deepEqual([pool.released, state.ready, codes], [7, false, [1]]);
});
