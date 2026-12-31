import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/12-recover');

test('표 1: 설계마다 잃은 주문과 돌아온 시간', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 돌아오는 시간의 단계', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
