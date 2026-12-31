import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, why } from './scenes.mjs';

const book = openChapter('warehouse/08-slots');

test('표 1: 슬롯의 수와 끝나는 때', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 큰 쿼리와 함께 돌 때', async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('원고의 코드: 기록의 숫자로 까닭을 가른다', async () => {
  const whyOf = await why();
  const job = (created, started, ended, slotMs, usual) => ({ created, started, ended, slotMs, usual });
  assert.equal(whyOf(job(0, 40_000, 50_000, 5_000_000, { slotMs: 5_000_000, ran: 10_000 })), '시작을 기다림');
  assert.equal(whyOf(job(0, 50_000, 110_000, 5_000_000, { slotMs: 5_000_000, ran: 60_000 })), '시작을 기다림');
  assert.equal(whyOf(job(0, 500, 60_500, 5_000_000, { slotMs: 5_000_000, ran: 10_000 })), '슬롯을 적게 받음');
  assert.equal(whyOf(job(0, 500, 60_500, 30_000_000, { slotMs: 5_000_000, ran: 10_000 })), '일이 늘어남');
  assert.equal(whyOf(job(0, 500, 10_500, 5_000_000, { slotMs: 5_000_000, ran: 10_000 })), '평소와 같음');
});
