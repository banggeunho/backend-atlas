// 표 1의 받는 양과 표 2의 넘길 수 있는 값을 진짜 Next.js로 다시 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('web/03-server-components');

test('표 1: 표시의 자리마다 브라우저가 받는 JS', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 서버에서 브라우저로 넘길 수 있는 값', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
