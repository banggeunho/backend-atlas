// 두 표를 다시 세고, 원고의 코드와 본문에 적은 값을 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { orders, T1, T2 } from './scenes.mjs';

const book = openChapter('api-contract/01-money');
const sum = (list) => list.reduce((a, b) => a + b, 0);

test('표: 반올림하는 자리', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 센트로 바꾸는 방법', () => assert.deepEqual(book.experimentRows(1), T2()));

test('본문의 예: 9,006원과 9,005원, 소수의 값', () => {
  assert.equal(3 * Math.round(3335 * 0.9), 9006);
  assert.equal(Math.round(10005 * 0.9), 9005);
  assert.equal(19.99 * 100, 1998.9999999999998);
  assert.equal(Array(10).fill(0.1).reduce((a, b) => a + b), 0.9999999999999999);
  assert.deepEqual([2.5, 3.5, -2.5].map(Math.round), [3, 4, -2]);
});

test('원고의 코드: 나눈 할인의 합은 늘 전체이고, 줄의 값을 넘지 않는다', async () => {
  const { discount, share } = await book.evaluate('할인하고 줄마다 나누기', {}, ['discount', 'share']);
  assert.equal(10005 - discount(10005, 1000), 9005);
  for (const prices of orders()) {
    const total = discount(sum(prices), 1500);
    const parts = share(total, prices);
    assert.equal(sum(parts), total);
    assert.ok(parts.every((part, i) => part >= 0 && part <= prices[i]));
  }
  assert.deepEqual(share(1000, [5000, 5000, 5000]), [334, 333, 333]);
  assert.deepEqual(share(300, [100, 200]), [100, 200]);
  assert.deepEqual(share(0, [0, 0]), [0, 0]);
});

test('원고의 코드: 모르는 모양의 금액은 거절한다', async () => {
  const { toCents } = await book.evaluate('글자를 정수로 읽기', { Error }, ['toCents']);
  assert.equal(toCents('19.99'), 1999);
  assert.equal(toCents('0.05'), 5);
  for (const bad of ['19.999', '1,999.00', '19', '-1.00', '1e3', '']) assert.throws(() => toCents(bad), /금액 모양/);
});
