import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/09-cost');

test('표 1: 대시보드가 한 달에 읽는 양', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 읽은 만큼과 쓴 슬롯만큼의 금액', async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
