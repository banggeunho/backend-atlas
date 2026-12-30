import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/13-review');

test('표 1: 초당 건수와 고른 것', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 한 달에 드는 돈', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
