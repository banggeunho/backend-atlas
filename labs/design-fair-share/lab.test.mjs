import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/09-fair-share');

test('표 1: 꺼내는 차례와 끝나는 때', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('돌아가며 고르는 쿼리는 큰 판매자에게도 한 바퀴에 하나만 준다', { timeout: 180_000 }, async () => {
  assert.deepEqual(await scenes.picked(), { big: 2, small: 40 });
});
test('하나씩 꺼내면 작은 판매자의 차례가 오지 않고, 여럿을 꺼내면 온다', { timeout: 180_000 }, async () => {
  assert.equal(await scenes.taken(1, 40), 0);
  assert.ok(await scenes.taken(40, 1) >= 20);
});
