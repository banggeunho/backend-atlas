// 표를 다시 얻고, 함께 돌리기가 옛 답만 내보내는지, 고친 셈이 정한 차이만 남기는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { answer, BY_HAND, differ, madeUp, newFee, oldFee, oneDay, T1 } from './scenes.mjs';

const book = openChapter('code-structure/14-legacy');
test('표: 다른 답을 찾은 수', () => assert.deepEqual(book.experimentRows(0), T1()));
test('원고의 표: 옛 셈이 실제로 내는 답', () => {
  const fees = [
    { total: 60000, zip: '63100', weight: 1 }, { total: 60000, zip: '04524', weight: 30 },
    { total: 10000, zip: '04524', weight: 30, grade: 'VIP' }, { total: 10000, weight: 1 },
  ];
  assert.deepEqual(fees.map((o) => answer(oldFee, o)), ['3000', '5000', '5000', '3000']);
  assert.deepEqual(fees.map((o) => answer(newFee, o)), ['0', '0', '0', 'TypeError']);
  assert.ok(BY_HAND.every((o) => !differ(o, oldFee, newFee)));
});
test('함께 돌리기: 늘 옛 답을 주고, 새 셈이 던져도 손님은 모른다', async () => {
  const notes = [];
  const { fee } = await book.evaluate('옛 답을 주면서 새 답을 적는다', { oldFee, newFee, differ, note: (o) => notes.push(o) }, ['fee']);
  const orders = oneDay(5000);
  for (const o of orders) assert.equal(fee(o), oldFee(o));
  assert.equal(notes.length, orders.filter((o) => differ(o, oldFee, newFee)).length);
  assert.ok(notes.length > 0);
});
test('옛 뜻을 살린 셈은 63650번부터만 다르고, 그것은 없는 번호다', async () => {
  const { fixedFee } = await book.evaluate('찾은 것을 넣은 배송비', {}, ['fixedFee']);
  assert.ok(oneDay(20000).every((o) => !differ(o, oldFee, fixedFee)));
  const left = madeUp(20000).filter((o) => differ(o, oldFee, fixedFee));
  assert.ok(left.length > 0 && left.every((o) => o.zip >= '63650'));
});
test('적는 곳이 멈춰도 손님은 옛 답을 받는다', async () => {
  const note = () => { throw new Error('적지 못함'); };
  const { fee } = await book.evaluate('옛 답을 주면서 새 답을 적는다', { oldFee, newFee, differ, note }, ['fee']);
  assert.equal(fee({ total: 60000, zip: '63100', weight: 1 }), 3000);
});
test('VIP의 뱃삯은 옛 셈도 고친 셈도 받지 않는다', async () => {
  const { fixedFee } = await book.evaluate('찾은 것을 넣은 배송비', {}, ['fixedFee']);
  const o = { total: 60000, zip: '63100', weight: 1, grade: 'VIP' };
  assert.deepEqual([oldFee(o), fixedFee(o)], [0, 0]);
});
