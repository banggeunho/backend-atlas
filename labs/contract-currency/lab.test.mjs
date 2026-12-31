// 두 표를 다시 계산하고, 원고의 금액 짝이 섞이거나 모르는 통화를 막는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('api-contract/02-currency');

test('표: 통화마다의 자릿수', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 되살린 금액', () => assert.deepEqual(book.experimentRows(1), T2()));

test('본문의 예: 화면용 자릿수', () => {
  const digits = (currency) => new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  assert.deepEqual(['KRW', 'JPY', 'USD', 'KWD', 'HUF', 'ISK'].map(digits), [0, 0, 2, 3, 0, 0]);
});

test('원고의 코드: 짝으로 더하고 보여 주며, 모르면 멈춘다', async () => {
  const { money, add, show } = await book.evaluate('통화와 함께 다니는 금액', { Error }, ['money', 'add', 'show']);
  assert.equal(show(money(1000, 'JPY')), '1000 JPY');
  assert.deepEqual([1000, 5, 0, 99].map((amount) => show(money(amount, 'USD'))), ['10.00 USD', '0.05 USD', '0.00 USD', '0.99 USD']);
  assert.deepEqual([[-5, 'USD'], [-1000, 'USD'], [-500, 'KRW']].map((one) => show(money(...one))), ['-0.05 USD', '-10.00 USD', '-500 KRW']);
  assert.deepEqual(add(money(1000, 'KRW'), money(500, 'KRW')), { amount: 1500, currency: 'KRW' });
  assert.throws(() => add(money(1000, 'KRW'), money(10, 'USD')), /통화가 다름/);
  for (const bad of [[1000, 'KWD'], [1000, undefined], [10.5, 'USD'], ['1000', 'KRW'], [2 ** 53, 'KRW']]) assert.throws(() => money(...bad));
});
