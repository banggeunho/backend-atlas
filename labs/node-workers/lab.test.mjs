import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPool } from './pool.mjs';
import { createPicker } from './pick.mjs';
import { cpusUsed, percentile, within } from './stats.mjs';
import { buildTable, DIMENSIONS, findSimilar } from './table.mjs';

const FILE = new URL('./test-worker.mjs', import.meta.url);

test('일은 워커 수까지만 함께 맡기고, 결과를 부른 쪽에 돌려준다', async (t) => {
  const pool = createPool({ file: FILE, size: 2 });
  t.after(pool.close);
  const answers = [1, 2, 3, 4, 5].map((n) => pool.run({ double: n }));
  assert.equal(pool.waiting(), 3);
  assert.deepEqual(await Promise.all(answers), [2, 4, 6, 8, 10]);
});

test('줄이 가득 차면 바로 거절한다', async (t) => {
  const pool = createPool({ file: FILE, size: 1, maxWaiting: 1 });
  t.after(pool.close);
  const first = pool.run({ double: 1 });
  const second = pool.run({ double: 2 });
  await assert.rejects(pool.run({ double: 3 }), /줄이 가득 참/);
  assert.deepEqual(await Promise.all([first, second]), [2, 4]);
});

test('워커가 죽으면 맡은 일만 실패하고, 새 워커가 다음 일을 잇는다', async (t) => {
  const pool = createPool({ file: FILE, size: 1 });
  t.after(pool.close);
  await pool.run({ double: 1 });
  const crashed = pool.run({ crash: true });
  const next = pool.run({ double: 4 });
  await assert.rejects(crashed, /일부러 죽음/);
  assert.equal(await next, 8);
});

test('process.exit으로 끝난 워커의 일도 실패로 알린다', async (t) => {
  const pool = createPool({ file: FILE, size: 1 });
  t.after(pool.close);
  await assert.rejects(pool.run({ exit: 3 }), /워커가 끝남: 3/);
});

test('넘길 수 없는 값은 그 일만 실패하고 워커는 남는다', async (t) => {
  const pool = createPool({ file: FILE, size: 1 });
  t.after(pool.close);
  await assert.rejects(pool.run({ call: () => 1 }), { name: 'DataCloneError' });
  assert.equal(await pool.run({ double: 2 }), 4);
});

test('넘길 수 없는 일이 많이 쌓여도 호출 스택이 넘치지 않는다', async (t) => {
  const pool = createPool({ file: FILE, size: 1 });
  t.after(pool.close);
  const first = pool.run({ double: 1 });
  const broken = Array.from({ length: 20_000 }, () => pool.run({ call: () => 1 }));
  const last = pool.run({ double: 3 });
  assert.equal(await first, 2);
  const results = await Promise.allSettled(broken);
  assert.ok(results.every(({ reason }) => reason?.name === 'DataCloneError'));
  assert.equal(await last, 6);
});

test('닫으면 기다리던 일과 실행 중인 일이 모두 실패로 끝난다', async () => {
  const pool = createPool({ file: FILE, size: 1 });
  const results = Promise.allSettled([pool.run({ forever: true }), pool.run({ double: 1 })]);
  await pool.close();
  assert.deepEqual((await results).map(({ status }) => status), ['rejected', 'rejected']);
});

test('닫은 뒤에 맡긴 일은 바로 거절한다', async () => {
  const pool = createPool({ file: FILE, size: 1 });
  await pool.close();
  await assert.rejects(pool.run({ double: 1 }), /풀을 닫음/);
  assert.equal(pool.waiting(), 0);
});

test('잰 구간에 끝난 요청만 센다', () => {
  const calls = [9, 10, 15, 20].map((at) => ({ at }));
  assert.deepEqual(within(calls, 10, 20), [{ at: 10 }, { at: 15 }]);
});

test('CPU는 서버마다 읽은 시각의 차이로 나눠 더한다', () => {
  const before = [{ cpuUs: 0, atUs: 0 }, { cpuUs: 100, atUs: 50 }];
  const after = [{ cpuUs: 100, atUs: 100 }, { cpuUs: 200, atUs: 250 }];
  assert.equal(cpusUsed(before, after), 1.5);
});

test('차례로 고르거나, 진행 중인 요청이 가장 적은 곳을 고른다', async () => {
  const chosen = async (how) => {
    const picker = createPicker(['a', 'b'], how);
    const seen = [];
    const slow = picker.use((target) => (seen.push(target), new Promise(() => {})));
    await picker.use(async (target) => seen.push(target));
    await picker.use(async (target) => seen.push(target));
    return { seen, slow };
  };
  assert.deepEqual((await chosen('turn')).seen, ['b', 'a', 'b']);
  assert.deepEqual((await chosen('least')).seen, ['a', 'b', 'b']);
  assert.throws(() => createPicker(['a'], '없음'), /모르는 방식/);
});

test('점수가 높은 순서로 자기 자신을 빼고 고른다', () => {
  const table = new Float32Array(4 * DIMENSIONS);
  [1, 3, 2, 5].forEach((value, id) => (table[id * DIMENSIONS] = value));
  assert.deepEqual(findSimilar(table, 0, 2), [3, 1]);
  assert.equal(buildTable(4, SharedArrayBuffer).buffer instanceof SharedArrayBuffer, true);
});

test('공유한 표와 따로 만든 표의 결과가 같다', () => {
  assert.deepEqual(findSimilar(buildTable(200, SharedArrayBuffer), 3), findSimilar(buildTable(200), 3));
});

test('백분위는 순위로 고르고, 빈 값이면 알린다', () => {
  assert.equal(percentile([4, 1, 3, 2], 50), 2);
  assert.throws(() => percentile([], 95), /잰 값이 없음/);
});
