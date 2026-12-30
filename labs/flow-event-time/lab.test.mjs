import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/05-event-time');

test('표 1: 기다리는 시간과 놓친 주문', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T1());
});
test('표 2: 세는 기준과 다시 처리', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T2());
});
test('놓친 주문과 창에 든 주문을 더하면 모두다', async () => {
  assert.equal(await scenes.total(), 10_000);
});
