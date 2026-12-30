// 표를 다시 얻고, 원고의 테스트가 틀린 환불에서 실패하고 고친 환불에서 통과하는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { breaks, exact, madeUp, makeFixed, makeOrder, PRICES, runTests, shrink, T1, T2, within } from './scenes.mjs';

const book = openChapter('code-structure/12-property');
test('표: 만든 순서가 찾은 수와 줄인 순서', async () => {
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('줄인 순서에서 하나라도 빼면 더는 어기지 않는다', async () => {
  for (const rule of [exact, within]) {
    const { last } = await shrink(rule);
    assert.ok(breaks(last, rule));
    last.forEach((_, i) => assert.ok(!breaks(last.toSpliced(i, 1), rule)));
  }
});
test('원고의 테스트: 틀린 환불만 잡고, 고친 환불은 지나간다', async () => {
  await assert.rejects(runTests('순서는 기계가 만든다', { makeOrder }), /Counterexample/);
  assert.equal(await runTests('순서는 기계가 만든다', { makeOrder: makeFixed }), 1);
  assert.ok(!madeUp(1000, 40).some((acts) => breaks(acts, exact, makeFixed) || breaks(acts, within, makeFixed)));
  assert.equal(makeFixed(PRICES).paid, 60000);
});
