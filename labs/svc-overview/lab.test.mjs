// 표를 다시 세고, 쿠폰을 먼저 배포했을 때 옛 주문이 무엇을 받는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { couponBoth, couponNew, orderOld, T1 } from './scenes.mjs';

const book = openChapter('service-evolution/00-overview');
test('표: 요구마다 건드리는 서비스', () => assert.deepEqual(book.experimentRows(0), T1()));
test('모양을 바꾸면 옛 주문의 금액이 숫자가 아니게 된다', () => {
  assert.ok(Number.isNaN(orderOld(30000, couponNew([3000]))));
});
test('옛 칸을 남기면 옛 주문도 두 장을 모두 뺀다', () => {
  assert.equal(orderOld(30000, couponBoth([3000])), 27000);
  assert.equal(orderOld(30000, couponBoth([3000, 2000])), 25000);
  assert.equal(orderOld(30000, couponBoth([])), 30000);
});
