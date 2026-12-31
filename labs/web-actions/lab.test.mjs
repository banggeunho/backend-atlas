// 표 1의 주문 수와 표 2의 하트를 진짜 Next.js와 Chrome으로 다시 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, undone } from './scenes.mjs';

const book = openChapter('web/11-actions');

test('표 1: 막는 방법마다 생긴 주문', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 하트를 누른 바로 뒤와 끝난 뒤', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('저장하는 동안 한 번 더 누르면 꺼진다', { timeout: 180_000 }, async () => {
  assert.equal(await undone(), '찜');
});
