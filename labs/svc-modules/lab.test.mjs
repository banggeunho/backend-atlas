// 표를 다시 얻고, 맞는 코드에는 아무 말도 하지 않는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { borrowed, BROKEN, crossings, GOOD, T1 } from './scenes.mjs';

const book = openChapter('service-evolution/02-modules');
test('표: 심은 것을 찾은 검사', () => assert.deepEqual(book.experimentRows(0), T1()));
test('맞는 코드에는 말하지 않는다', () => assert.deepEqual([crossings(GOOD), borrowed(GOOD)], [[], []]));
test('어디서 어디로 넘었는지 알려 준다', () => {
  assert.deepEqual(crossings(BROKEN[0][1]), ['settlement/close.js -> order/store.js']);
  assert.deepEqual(crossings(BROKEN[1][1]), ['stock/reserve.js -> order/index.js']);
  assert.deepEqual(borrowed(BROKEN[2][1]), ['settlement/close.js: orders']);
});
test('짧은 검사가 틀리는 때: 안쪽 폴더, 경로 별칭, 소문자와 스키마를 붙인 SQL', () => {
  assert.equal(crossings({ 'order/db/store.js': "import { place } from '../place.js';" }).length, 1);
  assert.deepEqual(crossings({ 'settlement/close.js': "import { save } from 'src/order/store.js';" }), []);
  assert.deepEqual(borrowed({ 'settlement/close.js': '`select * from orders`; `SELECT * FROM ordering.orders`' }), []);
});
