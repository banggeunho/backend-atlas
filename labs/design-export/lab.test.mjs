import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/08-export');

test('표 1: 바로 주기와 나눠 만들기', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 같은 요청을 하나로', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('조각을 만들다 두 번 꺼져도 빠지거나 겹치는 줄이 없다', async () => {
  assert.deepEqual(await scenes.resumed(), scenes.every);
});
