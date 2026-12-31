// 표 1의 그린 횟수와 표 2의 메모가 간 자리를 진짜 Next.js와 Chrome으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('web/04-rerender');

test('표 1: 상태를 둔 곳마다 상품 줄을 그린 횟수', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 줄의 이름마다 메모가 붙는 상품', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
