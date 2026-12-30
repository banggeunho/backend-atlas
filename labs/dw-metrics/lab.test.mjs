import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/06-metrics');

test('표 1: 날마다의 값을 더한 것과 한 번에 센 것', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 비율의 평균과 더한 뒤의 비율', async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
