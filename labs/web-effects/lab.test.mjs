// 표 1의 늦게 온 답과 표 2의 남은 일을 진짜 Next.js와 Chrome으로 다시 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, whileWaiting } from './scenes.mjs';

const book = openChapter('web/05-effects');

test('표 1: 접시를 골랐을 때 보이는 가격', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: effect를 고치기 전과 뒤', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('비우고 물으면 기다리는 동안 앞 상품의 가격이 보이지 않는다', { timeout: 180_000 }, async () => {
  assert.deepEqual(await whileWaiting(), ['30,000', '', '']);
});
