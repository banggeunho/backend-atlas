import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { afterEmpty, recentDays, T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/12-incremental');

test('표 1: 고르고 쓰는 방법마다 오늘 생긴 일', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 같은 주문이 두 줄이 되는 때', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('바꿀 날 네 칸을 적고 같은 날을 고른다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await recentDays(), [0, 1, 2, 3]);
});
test('빈 표에서 시작해도 다음 날의 주문이 들어온다', { timeout: 60_000 }, async () => {
  assert.equal(await afterEmpty(), 4);
});
