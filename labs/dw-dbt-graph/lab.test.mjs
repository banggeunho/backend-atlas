import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/10-dbt-graph');

test('표 1: 고른 범위마다 만든 모델과 매출', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 저장하는 방법과 뒤에 들어온 주문', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
