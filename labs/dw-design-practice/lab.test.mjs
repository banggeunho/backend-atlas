import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, adjustments, duplicates, lateEvent, linesWithOpenEnd } from './scenes.mjs';

const book = openChapter('warehouse/16-design-practice');

test('표 1: 심은 실수 여섯이 바꾸는 지급액', { timeout: 60_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 운영하며 생기는 일 넷', { timeout: 60_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('주문과 종류마다 한 줄이고, 마감 뒤의 차이는 조정으로 나온다', { timeout: 60_000 }, async () => {
  assert.equal(await duplicates(), 0);
  assert.deepEqual(await adjustments(''), []);
  assert.deepEqual(await adjustments(lateEvent), [[7, 21000]]);
  assert.deepEqual(await adjustments(lateEvent, [[7, 21000]]), []);
});
test('지금의 수수료를 끝난 날 없이 적어도 줄이 빠지지 않는다', { timeout: 60_000 }, async () => {
  assert.equal(await linesWithOpenEnd("UPDATE shop.fees SET valid_to = NULL WHERE valid_to = DATE '9999-12-31'"), await linesWithOpenEnd(''));
});
