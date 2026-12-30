// 표는 진짜 Chrome에서 적은 요청(result.json)과 견주고, 원고의 코드를 그 요청에 건다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './rows.mjs';

const book = openChapter('security/06-cookies');
const { allow } = await book.evaluate('바꾸는 요청은 우리 화면이 시킨 것만', {}, ['allow']);
const ours = new Set(['https://www.shop.example']);

test('표: 요청마다 실려 온 쿠키', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 도착한 요청과 코드의 판단', () => assert.deepEqual(book.experimentRows(1), T2((req) => allow(req, ours))));

test('원고의 코드: 헤더가 없으면 출처를 목록과 견준다', () => {
  const post = (headers) => allow({ method: 'POST', headers }, ours);
  assert.equal(post({ origin: 'https://www.shop.example' }), true);
  assert.equal(post({ origin: 'https://www.shop.example.fake' }), false);
  assert.equal(post({}), false);
  assert.equal(post({ 'sec-fetch-site': 'same-site', origin: 'https://www.shop.example' }), true);
  assert.equal(post({ 'sec-fetch-site': 'same-site', origin: 'https://blog.shop.example' }), false);
  assert.equal(allow({ method: 'GET', headers: { 'sec-fetch-site': 'cross-site' } }, ours), true);
});

test('원고의 코드: 쿠키 한 줄', async () => {
  const { cookie } = await book.evaluate('로그인 쿠키 만들기', { id: 'abc' }, ['cookie']);
  assert.equal(cookie, '__Host-session=abc; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=43200');
});
