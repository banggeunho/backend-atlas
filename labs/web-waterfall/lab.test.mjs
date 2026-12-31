// 표 1의 걸린 시간과 표 2의 요청 수를 진짜 Next.js로 다시 잰다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('web/06-waterfall');

test('표 1: 묻는 순서마다 페이지가 걸린 시간', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 같은 것을 묻는 방법마다 API가 받은 요청', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
