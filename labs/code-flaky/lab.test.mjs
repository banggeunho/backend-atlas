// 표를 다시 얻고, 원고의 두 테스트가 맞는 코드에서 통과하고 틀린 코드에서 실패하는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { byGate, gate, makeStock, retry, runTests, T1 } from './scenes.mjs';

const book = openChapter('code-structure/10-flaky');
test('표: 겹친 두 요청의 버그가 드러난 수', async () => assert.deepEqual(book.experimentRows(0), await T1()));

test('원고의 테스트: 재시도는 기다리지 않고 확인된다', async () => {
  const started = performance.now();
  assert.equal(await runTests('기다림을 받아 건너뛰기', { retry }), 1);
  assert.ok(performance.now() - started < 1000);
  await assert.rejects(runTests('기다림을 받아 건너뛰기', { retry: async (work) => work() }), /멈춤/);
  await assert.rejects(retry(async () => { throw new Error('끝까지'); }, async () => {}), /끝까지/);
});

test('원고의 테스트: 틀린 재고만 잡는다', async () => {
  const stockOf = (broken) => (io) => makeStock(io, broken);
  await assert.rejects(runTests('읽은 뒤에 끼어들기', { gate, makeStock: stockOf(true) }), assert.AssertionError);
  const locked = (io) => {
    const row = { left: 10 }; let last = Promise.resolve();
    return { row, take: (who) => { last = last.then(async () => { const { left } = row; await io(who); row.left = left - 1; }); return last; } };
  };
  // 한 줄로 세우면 b가 a를 기다리므로, 이 테스트는 b를 기다리지 않고 문을 연다.
  assert.equal(await runTests('읽은 뒤에 끼어들기', { gate, makeStock: locked }), 1);
  assert.equal(await byGate(5, false), 0);
});
test('읽기를 기다리는 재고는 나도 읽은 뒤에 문을 열어야 버그가 보인다', async () => {
  const run = async (waitForSecond) => {
    const row = { left: 10 }; const g = gate(); const read = Promise.withResolvers();
    const take = async (who) => {
      if (who === '나') await null;
      const { left } = row;
      if (who === '나') read.resolve(); else await g.stop();
      row.left = left - 1;
    };
    const first = take('가'); await g.reached;
    if (!waitForSecond) { g.open(); await first; }
    const second = take('나');
    if (waitForSecond) await read.promise;
    g.open(); await Promise.all([first, second]);
    return row.left;
  };
  assert.deepEqual([await run(false), await run(true)], [8, 9]);
});
