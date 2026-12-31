// 표 1의 도착한 때와 표 2의 실패한 화면을 진짜 Next.js와 Chrome으로 다시 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('web/07-streaming');

test('표 1: 감싼 자리마다 조각이 도착한 때', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 추천이 실패했을 때 남는 화면', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
