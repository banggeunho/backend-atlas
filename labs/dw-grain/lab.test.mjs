import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { duplicated, T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/04-grain');

test('표 1: 붙이는 방법마다의 매출', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 붙인 뒤의 줄 수와 평균', async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('원고의 코드: 주문은 한 줄씩이고 결제는 2번 주문이 두 줄이다', async () => {
  const { orders, payments } = await duplicated();
  assert.deepEqual([orders, payments.map((row) => row.order_id)], [[], [2]]);
});
test('원고의 코드: 나눠 적은 배송비의 합은 처음과 같다', async () => {
  const { share } = await book.evaluate('배송비를 상품에 나눠 적기', {}, ['share']);
  assert.deepEqual(share(3000, [10000, 10000, 10000]), [1000, 1000, 1000]);
  assert.deepEqual(share(3000, [0, 0]), [0, 3000]);
  for (const parts of [[1, 1, 1], [30000, 7000, 13000], [5]]) {
    const got = share(1000, parts);
    assert.equal(got.reduce((a, b) => a + b, 0), 1000);
    assert.ok(got.every((won) => won >= 0));
  }
});
