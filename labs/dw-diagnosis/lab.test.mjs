import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, healthy } from './scenes.mjs';

const book = openChapter('warehouse/15-diagnosis');

test('표 1: 고장마다 처음 달라지는 표', { timeout: 60_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 틀린 모양', { timeout: 60_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('고장이 없으면 여섯 표가 같고 틀린 날이 없다', { timeout: 60_000 }, async () => {
  const [steps, [shape]] = await healthy();
  assert.equal(new Set(steps.map((row) => `${row.n} ${row.total}`)).size, 1);
  assert.equal(steps.length, 6);
  assert.equal(Number(shape.days), 0);
});
