import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handler } from './normalize.mjs';

const currencyOf = (cookies) => handler({ request: { cookies } }).cookies.currency.value;

test('아는 통화는 그대로 둔다', () => assert.equal(currencyOf({ currency: { value: 'USD' } }), 'USD'));
test('소문자는 대문자로 맞춘다', () => assert.equal(currencyOf({ currency: { value: 'usd' } }), 'USD'));
test('모르는 값은 KRW로 바꾼다', () => assert.equal(currencyOf({ currency: { value: 'abc' } }), 'KRW'));
test('쿠키가 없으면 KRW를 넣는다', () => assert.equal(currencyOf({}), 'KRW'));
test('다른 쿠키는 건드리지 않는다', () => {
  const { cookies } = handler({ request: { cookies: { session: { value: 'm1' } } } });
  assert.equal(cookies.session.value, 'm1');
});
