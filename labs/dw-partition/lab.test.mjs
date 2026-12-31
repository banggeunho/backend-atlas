import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/02-partition');

test('표 1: 조건의 모양과 읽은 날', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 들어온 날과 주문한 날로 센 주문', async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
