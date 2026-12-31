import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { answers, T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/07-skew');

test('표 1: 일꾼의 수와 끝나는 때', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 고치는 방법마다의 끝나는 때', async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('원고의 코드: 고친 두 SQL은 처음과 같은 답을 낸다', async () => {
  const { plain, split, early } = await answers();
  assert.equal(plain.length, 3);
  assert.deepEqual([split, early], [plain, plain]);
});
