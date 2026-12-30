// 원고의 코드가 표의 답을 그대로 내는지, 속에 든 칸과 줄어든 값에서도 맞는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { ANSWERS, CHANGES, GOOD, SPEC, T1, T2 } from './scenes.mjs';

const book = openChapter('api-contract/12-spec');

test('표: 명세와 다른 답과 바뀐 명세', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});

test('원고의 코드: 답과 명세가 다른 곳', async () => {
  const { check } = await book.evaluate('명세와 다른 곳 찾기', {}, ['check']);
  assert.deepEqual(check(SPEC, GOOD), []);
  for (const [name, body, found] of ANSWERS) assert.deepEqual(check(SPEC, body), found ? [found] : [], name);
  const list = { type: 'object', required: ['items'], properties: { items: { type: 'array', items: SPEC } } };
  assert.deepEqual(check(list, { items: [GOOD, { ...GOOD, amount: 1.5 }] }), ['body.items[1].amount: number']);
  assert.deepEqual([10, 1.5, '10'].map((v) => check({ type: 'number' }, v)), [[], [], ['body: string']]);
  assert.deepEqual(check(SPEC, JSON.parse('{"__proto__":1,"id":"a","amount":1,"status":"paid","coupon":"c"}')), ['body.__proto__: 안 적힘']);
});

test('원고의 코드: 응답에서 늘어난 것만 깨지는 변경으로 본다', async () => {
  const { broken } = await book.evaluate('깨질 수 있는 변경 찾기', {}, ['broken']);
  for (const [name, next, found] of CHANGES) assert.deepEqual(broken(SPEC, next), found, name);
  const status = (value) => ({ ...SPEC, properties: { ...SPEC.properties, status: value } });
  assert.deepEqual(broken(SPEC, status({ type: 'string', enum: ['paid'] })), []);
  assert.deepEqual(broken(SPEC, status({ type: 'string' })), ['status: 모든 값 늘어남']);
  assert.deepEqual(broken(status({ type: 'string' }), SPEC), []);
  assert.deepEqual(broken(SPEC, { ...SPEC, required: ['id'] }).length, 3);
});
