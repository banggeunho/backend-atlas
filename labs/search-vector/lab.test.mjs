// 그래프로 찾은 비율과 합친 순위를 다시 계산하고, 원고의 코드를 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { LISTS, T1, T2 } from './scenes.mjs';

const book = openChapter('search/13-vector');

test('표: 견준 수와 찾은 비율', async () => assert.deepEqual(book.experimentRows(0), await T1()));
test('표: 합친 순위', async () => assert.deepEqual(book.experimentRows(1), await T2()));

test('원고의 코드: 합친 순위가 표와 같다', async () => {
  const { merge } = await book.evaluate('등수만으로 합치기', {}, ['merge']);
  assert.deepEqual(merge([LISTS.words, LISTS.meaning]), book.experimentRows(1).map(([name]) => name));
  assert.deepEqual(merge([['가', '나'], []]), ['가', '나']);
});

test('원고의 코드: 200만 개에 768이면 6.6GiB쯤이다', async () => {
  const { graphGiB } = await book.evaluate('그래프가 쓸 메모리를 어림하기', {}, ['graphGiB']);
  assert.equal(graphGiB({ products: 2_000_000, dimension: 768 }).toFixed(1), '6.6');
});
