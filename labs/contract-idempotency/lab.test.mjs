// 두 표를 다시 얻고, 원고의 처리기에 겹친 요청과 남의 키를 보낸다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { makeShop, print, T1, T2 } from './scenes.mjs';

const book = openChapter('api-contract/10-idempotency');

test('표: 같은 키의 요청 다섯', async () => assert.deepEqual(book.experimentRows(0), await T1()));
test('표: 지문', () => {
  assert.deepEqual(book.experimentRows(1), T2());
  assert.equal(print({ a: [{ y: 1, x: null }] }), print({ a: [{ x: null, y: 1 }] }));
  for (const [a, b] of [[{ v: {} }, { v: [] }], [{ v: [1, 2] }, { v: [2, 1] }], [{ v: null }, {}]]) assert.notEqual(print(a), print(b));
});

test('원고의 코드: 동시에 스무 번 보내도 주문은 하나다', async () => {
  const shop = makeShop();
  const answers = await Promise.all(Array.from({ length: 20 }, () => shop.send({ item: '가방' })));
  assert.equal(shop.orders.length, 1);
  assert.equal(answers.filter(({ status }) => status === 201).length, 1);
  assert.ok(answers.every(({ status }) => [201, 409].includes(status)));
});

test('원고의 코드: 주인이 다르면 다른 키이고, 키가 없으면 거절한다', async () => {
  const shop = makeShop();
  const [a, b] = [await shop.send({ item: '가방' }, '1', 'A'), await shop.send({ item: '신발' }, '1', 'B')];
  assert.deepEqual([a.body.id, b.body.id], ['o1', 'o2']);
  // 이어 붙이면 같아지는 짝도 섞이지 않는다.
  await shop.send({ item: '모자' }, 'c', 'a","b');
  assert.equal((await shop.send({ item: '양말' }, 'b","c', 'a')).status, 201);
  assert.equal((await shop.send({ item: '가방' }, '')).status, 400);
});
