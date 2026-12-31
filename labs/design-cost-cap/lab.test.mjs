import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/10-cost-cap');

test('표 1: 줄이는 방법과 남는 비용', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 주문 하나에 드는 돈', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
