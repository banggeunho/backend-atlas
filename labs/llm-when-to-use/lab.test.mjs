// 두 표를 다시 계산하고, 원고의 규칙과 식이 표와 같은 값을 내는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { QUESTIONS } from '../llm-common/questions.mjs';
import { neededRight, PRICE, RULES, T1, T2 } from './scenes.mjs';

const book = openChapter('llm/01-when-to-use');

test('표: 규칙이 맡은 문의', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  assert.equal(QUESTIONS.length, 40);
  assert.equal(QUESTIONS.filter((one) => one.kind === 'delivery').length, 16);
});
test('표: 맞아야 하는 비율', () => assert.deepEqual(book.experimentRows(1), T2()));

test('원고의 코드: 마지막 규칙과 같은 문의를 맡고 번호를 그대로 돌려준다', async () => {
  const { route } = await book.evaluate('확실한 것만 맡는 규칙', {}, ['route']);
  const last = RULES['번호가 하나이고 다른 뜻이 없을 때만'];
  for (const { text } of QUESTIONS) {
    const got = route(text);
    assert.equal(got.to === '배송 조회', last(text), text);
    if (got.id) assert.ok(text.includes(got.id));
  }
});

test('원고의 코드: 손해가 아닌 비율', async () => {
  const { neededRight: needed } = await book.evaluate('손해가 아닌 비율', {}, ['neededRight']);
  assert.equal(needed({ ...PRICE, loss: 60000 }), neededRight(60000));
  assert.equal(needed({ ...PRICE, loss: 1000 }), 0);
});

test('원고의 코드: 번호가 둘이거나 모양이 다르거나 배송비를 물으면 넘긴다', async () => {
  const { route } = await book.evaluate('확실한 것만 맡는 규칙', {}, ['route']);
  const id = '20261228-000101';
  for (const text of [`${id} 배송비는 얼마예요?`, `${id} 말고 20261228-000102 배송 어디예요?`, `${id}9 배송 어디예요?`]) assert.equal(route(text).to, '모델', text);
  assert.deepEqual(route(`${id} 배송 어디예요?`), { to: '배송 조회', id });
  assert.deepEqual(route(`${id} 배송 어디예요?`), { to: '배송 조회', id });
});
