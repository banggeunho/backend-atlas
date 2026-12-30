import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, kindsOf } from './scenes.mjs';

const book = openChapter('warehouse/13-fingerprint');

test('표 1: 뜻이 같은 값과 다른 값', { timeout: 60_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 40만 상품에서 바뀌었다고 나온 수', { timeout: 60_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('새로 옴, 바뀜, 사라짐을 나누고 그대로인 것은 내지 않는다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await kindsOf([[1, 'a'], [2, 'b2'], [3, 'c']], [[1, 'a'], [2, 'b'], [4, 'd']]), { 2: '바뀜', 3: '새로 옴', 4: '사라짐' });
});
