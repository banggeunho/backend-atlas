// 표 1의 담은 뒤의 개수와 표 2의 조회 수를 진짜 Next.js와 Chrome으로 다시 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { afterLost, T1, T2 } from './scenes.mjs';

const book = openChapter('web/10-server-state');

test('표 1: 값을 두는 곳마다 담은 뒤의 개수', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 세 곳에서 같은 것을 물을 때의 요청', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('담겼는데 답만 잃어도 윗줄이 다시 물어 맞는다', { timeout: 180_000 }, async () => {
  assert.equal(await afterLost(), '1');
});
