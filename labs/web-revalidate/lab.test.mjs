// 표 1의 버리는 방법과 표 2의 서버 두 대를 진짜 Next.js로 다시 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('web/09-revalidate');

test('표 1: 버리는 방법마다 보이는 가격', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 서버가 두 대일 때 버린 뒤의 가격', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
