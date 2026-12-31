// 표 1의 실려 간 값과 표 2의 막힌 일을 진짜 Next.js와 Chrome으로 다시 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('web/12-exposure');

test('표 1: 넘기는 방법마다 원가가 실려 가는지', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 확인을 둔 곳마다 막히는 일', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
const cancelWith = async (rows, id) => {
  const fits = (where) => (row) => Object.entries(where).every(([key, value]) => row[key] === value);
  const db = { order: {
    updateMany: async ({ where, data }) => { const hit = rows.filter(fits(where)); hit.forEach((row) => Object.assign(row, data)); return { count: hit.length }; },
    findFirst: async ({ where }) => rows.find(fits(where)) ?? null,
  } };
  const code = book.codeOf('내 주문만 취소하기').replace('export ', '');
  const { cancelOrder } = await evaluate(code, { db, requireUser: async () => ({ id: 'u1' }) }, ['cancelOrder']);
  return cancelOrder(id);
};
test('취소는 내 주문이고 아직 취소할 수 있을 때만 된다', async () => {
  const rows = [{ id: '1', userId: 'u1', state: 'paid' }, { id: '2', userId: 'u1', state: 'shipped' }, { id: '3', userId: 'u2', state: 'paid' }];
  assert.equal(await cancelWith(rows, '1'), 'cancelled');
  assert.equal(await cancelWith(rows, '1'), 'cancelled');
  assert.equal(await cancelWith(rows, '2'), 'shipped');
  assert.equal(await cancelWith(rows, '3'), 'none');
  assert.deepEqual(rows.map((row) => row.state), ['cancelled', 'shipped', 'paid']);
});
