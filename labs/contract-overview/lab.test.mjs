// 표를 다시 얻고, 쉬운 주문에서는 두 코드의 차이가 드러나지 않는 것도 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { agreed, ORDER, plain, readAgreed, readPlain, T1 } from './scenes.mjs';

const book = openChapter('api-contract/00-overview');

test('표: 두 코드로 보낸 같은 주문', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  for (const [name, right, first, next] of T1()) {
    assert.notEqual(first, right, name);
    assert.equal(next, right, name);
  }
});

test('쉬운 주문에서는 처음 코드도 맞는다', () => {
  const easy = { ...ORDER, id: 1042n, amount: 2000, at: new Date('2026-12-30T05:00:00Z'), name: '가방', memo: '문 앞' };
  assert.deepEqual(readPlain(plain(easy)), readAgreed(agreed(easy)));
});

test('없는 메모는 null이고 칸은 늘 있다', () => assert.equal(JSON.parse(agreed(ORDER)).memo, null));
