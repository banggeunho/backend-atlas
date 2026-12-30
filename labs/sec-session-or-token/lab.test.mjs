// 진짜 서명을 만들어 원고의 확인 코드에 넣는다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { verify } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { issue, keys, naive, now, passes, tokens, ways } from './model.mjs';

const book = openChapter('security/05-session-or-token');
const { check } = await book.evaluate('방식을 정해 두고 적힌 것까지 확인하기', { verify }, ['check']);
const strict = (token) => check(token, keys, { iss: 'https://login.shop.example', aud: 'orders' }, now);

test('표: 회수가 늦는 시간과 저장소가 받는 요청', () => {
  assert.deepEqual(book.experimentRows(0), ways());
});

test('표: 여러 가지 토큰과 두 가지 확인', () => {
  const rows = Object.entries(tokens).map(([name, token]) => [name, passes(naive)(token), passes(strict)(token)]);
  assert.deepEqual(book.experimentRows(1), rows);
  assert.equal(strict(tokens['맞는 토큰']).sub, '41');
});

test('원고의 코드: 서명이 맞아도 꼭 있어야 할 값이 없으면 거절한다', () => {
  for (const change of [{ exp: undefined }, { iat: undefined }, { sub: undefined }, { exp: '1600' }]) {
    assert.throws(() => strict(issue(change)), /우리 것이 아니거나 늦음/);
  }
  assert.equal(strict(issue({})).sub, '41');
  assert.throws(() => strict(`${issue({})}.x`), /모르는 방식/);
});

test('원고의 코드: 회수한 때까지 만든 토큰만 거절한다', async () => {
  const { notCut } = await book.evaluate('회수한 때보다 먼저 만든 토큰 거절하기', {}, ['notCut']);
  const cuts = new Map([['41', 1000]]);
  assert.throws(() => notCut({ sub: '41', iat: 1000 }, cuts, now, now), /다시 로그인/);
  assert.equal(notCut({ sub: '41', iat: 1001 }, cuts, now, now).iat, 1001);
  assert.equal(notCut({ sub: '42', iat: 900 }, cuts, now - 30, now).sub, '42');
  assert.throws(() => notCut({ sub: '42', iat: 900 }, cuts, now - 31, now), /오래됨/);
});
