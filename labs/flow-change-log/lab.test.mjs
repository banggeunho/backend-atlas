import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/02-change-log');

test('표 1: 두 방법이 본 변화', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 같은 변경을 두 번 받은 뒤', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('고치지 않은 긴 글은 값 대신 안 바뀜 표시로 온다', { timeout: 180_000 }, async () => {
  const change = await scenes.untouchedLong();
  assert.match(change, /price\[integer\]:200/);
  assert.match(change, /story\[text\]:unchanged-toast-datum/);
});
