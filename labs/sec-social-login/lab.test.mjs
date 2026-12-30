// 흉내 낸 로그인 제공자로 표를 다시 만들고, 원고의 코드로 로그인을 끝까지 해 본다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, makeProvider } from './model.mjs';

const book = openChapter('security/08-social-login');
const { begin } = await book.evaluate('로그인을 시작할 때', { createHash, randomBytes }, ['begin']);
const { back } = await book.evaluate('돌아왔을 때 확인하기', {}, ['back']);
const set = { authorizeUrl: 'https://id.example/authorize', clientId: 'shop', backUrl: 'https://www.shop.example/login/back' };

test('표: 값 셋이 막는 것과 돌아올 주소', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
  assert.deepEqual(book.experimentRows(1), T2());
});

// 로그인 시도마다 한 줄. take는 DELETE … RETURNING처럼 지우면서 꺼낸다.
const makeFlows = () => {
  const rows = new Map();
  const key = (id, state) => `${id}:${state}`;
  return {
    put: async (id, state, flow) => { rows.set(key(id, state), flow); },
    take: async (id, state) => {
      const flow = rows.get(key(id, state));
      rows.delete(key(id, state));
      return flow;
    },
  };
};
const start = async (provider, flows, id, user) => {
  const ask = Object.fromEntries(new URL(await begin(id, set, flows)).searchParams);
  return { code: provider.allow(user, { challenge: ask.code_challenge, nonce: ask.nonce }), state: ask.state };
};
const on = (provider, flows) => ({
  flows,
  redeem: provider.redeem,
  findOrMake: async (iss, sub) => `${iss}#${sub}`,
  newSession: async (old, user) => ({ old, user }),
});

test('원고의 코드: 시작한 브라우저만 로그인되고, 같은 주소는 함께 와도 한 번만 쓰인다', async () => {
  const [provider, flows] = [makeProvider(), makeFlows()];
  const mine = await start(provider, flows, 's1', '41');
  const both = await Promise.allSettled([1, 2].map(() => back('s1', mine, on(provider, flows))));
  assert.deepEqual(both.map((one) => one.status), ['fulfilled', 'rejected']);
  assert.deepEqual(both[0].value, { old: 's1', user: 'https://id.example#41' });
  assert.match(both[1].reason.message, /시작한 적이 없음/);
});

test('원고의 코드: 화면 둘에서 시작해도 서로 덮지 않는다', async () => {
  const [provider, flows] = [makeProvider(), makeFlows()];
  const two = [await start(provider, flows, 's1', '41'), await start(provider, flows, 's1', '41')];
  for (const one of two) assert.ok((await back('s1', one, on(provider, flows))).user);
});

test('원고의 코드: 남의 코드는 state를 맞춰도 막힌다', async () => {
  const [provider, flows] = [makeProvider(), makeFlows()];
  const [guest, thief] = [await start(provider, flows, '손님', '손님'), await start(provider, flows, '도둑', '도둑')];
  await assert.rejects(back('손님', thief, on(provider, flows)), /시작한 적이 없음/);
  await assert.rejects(back('손님', { code: thief.code }, on(provider, flows)), /시작한 적이 없음/);
  await assert.rejects(back('도둑', { ...thief, code: guest.code }, on(provider, flows)), /PKCE/);
});
