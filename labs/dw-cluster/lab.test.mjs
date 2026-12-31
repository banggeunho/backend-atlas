import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/03-cluster');

test('표 1: 정렬 순서와 읽은 블록', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 나눠 넣은 횟수와 읽은 블록', async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
