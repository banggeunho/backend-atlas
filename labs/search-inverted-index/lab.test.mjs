// 원고의 코드로 역색인을 만들어 표를 다시 셈하고, 찾은 결과를 하나씩 읽은 결과와 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { products, QUERIES, T1 } from './model.mjs';

const book = openChapter('search/01-inverted-index');
const { build } = await book.evaluate('단어마다 상품 번호 모으기', {}, ['build']);
const { find, seek } = await book.evaluate('목록을 건너뛰며 겹치기', {}, ['find', 'seek']);

test('표: 검색어마다 읽은 양', () => assert.deepEqual(book.experimentRows(0), T1({ build, find })));

test('역색인과 하나씩 읽기의 결과가 같다', () => {
  const lists = build(products, (name) => name.split(' '));
  for (const query of [...QUERIES, '나이키 여름 샌들', '흰색 230 푸마']) {
    const words = query.split(' ');
    const scanned = products.filter(({ name }) => words.every((word) => name.split(' ').includes(word))).map(({ id }) => id);
    assert.deepEqual(find(lists, words), scanned, query);
  }
});

test('원고의 코드: 끝을 넘어도 자리를 돌려준다', () => {
  assert.deepEqual([0, 5, 6, 99].map((id) => seek([1, 5, 9], id, 0)), [0, 1, 2, 3]);
  assert.deepEqual(find(new Map([['가', [1, 2]]]), ['가', '없음']), []);
});
