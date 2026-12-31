import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { halfArrived, T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/11-dbt-tests');

test('표 1: 고장마다 잡는 테스트', { timeout: 300_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 테스트가 실패한 뒤 보고서가 읽는 값', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('두 표를 읽는 테스트는 보고서도 원본의 합을 읽어야 막는다', { timeout: 180_000 }, async () => {
  assert.equal(await halfArrived(), 110000);
  const plain = book.codeOf('통과한 것만 보고서로').replace(/^.*source\(.*\n/m, '');
  assert.equal(await halfArrived(plain), 80000);
});
