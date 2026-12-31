import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { broken, T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/05-dimension');

test('표 1: 등급을 붙이는 때마다의 11월 매출', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 기간의 끝을 다루는 방법', async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('원고의 코드: 겹친 이력, 빈 이력, 닫기만 한 이력을 찾는다', async () => {
  assert.deepEqual(await broken(), { fine: 0, overlap: [1], gap: [1], closed: [1] });
});
