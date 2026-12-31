import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { sidesOf, T1, T2, unknownAfter } from './scenes.mjs';

const book = openChapter('warehouse/14-rebuild');

test('표 1: 차이를 찾는 네 방법', { timeout: 60_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 달라진 만큼의 까닭', { timeout: 60_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('겹친 줄은 양쪽에 수가 다르게 나온다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await sidesOf("INSERT INTO shop.daily_new SELECT * FROM shop.daily WHERE sale_date = DATE '2026-12-03' AND seller_id = 7"), [['새로만', 7, 2], ['전에만', 7, 1]]);
});
test('두 번 들어간 줄도 까닭을 모르는 줄로 나온다', { timeout: 60_000 }, async () => {
  assert.equal(await unknownAfter(''), 0);
  assert.equal(await unknownAfter("INSERT INTO shop.daily_new SELECT * FROM shop.daily WHERE sale_date = DATE '2026-12-03' AND seller_id = 7"), 1);
});
