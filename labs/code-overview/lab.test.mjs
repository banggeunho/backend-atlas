// 파일 수의 표와, 기준을 낮춘 뒤 두 코드가 45,000원 주문을 어떻게 다루는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { DIVIDED, MIXED, pay, refund, split, T1, toEdit } from './scenes.mjs';

const book = openChapter('code-structure/00-overview');
test('표: 고칠 파일과 다시 볼 파일', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  for (const files of [MIXED, DIVIDED]) for (const { uses } of Object.values(files)) assert.ok(uses.every((name) => files[name]));
  assert.deepEqual([Object.keys(MIXED).length, Object.keys(DIVIDED).length], [8, 13]);
  assert.deepEqual(toEdit(DIVIDED, 'limit'), ['fee']);
});
test('저마다 셈하면 낸 돈보다 많이 돌려준다', () => {
  assert.deepEqual([pay(45000), refund(45000)], [45000, 48000]);
  assert.deepEqual([pay(60000), refund(60000), pay(10000), refund(10000)], [60000, 60000, 13000, 13000]);
});
test('적어 둔 값을 쓰면 낸 돈만 돌려준다', () => {
  for (const total of [10000, 39999, 40000, 45000, 60000]) assert.equal(split.refund(split.pay(total)), split.pay(total).paid);
  assert.equal(split.refund({ total: 45000, fee: 3000, paid: 48000 }), 48000);
});
