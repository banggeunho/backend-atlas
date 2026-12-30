import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/01-batch-or-stream');

test('표 1: 도는 간격과 늦음', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 한 시간 멈춘 뒤 따라잡기', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('들어오는 만큼만 처리하면 끝내 따라잡지 못한다', async () => {
  assert.equal(await scenes.never(), Infinity);
});
