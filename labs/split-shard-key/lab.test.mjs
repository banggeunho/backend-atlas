// 원고의 표를 모형으로 다시 세고, 코드를 그대로 실행한다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { hash } from '../split-common/hash.mjs';
import { judge, makeOrders, MIX, stockTogether } from './model.mjs';

const book = openChapter('data-split/04-shard-key');

test('그림: 모형이 쓰는 요청의 비율', () => {
  const rows = book.figureOf('주문 서비스의 요청은 무엇을 들고 올까?').rows.map(({ cells }) => cells[0]);
  assert.deepEqual(rows, Object.values(MIX).map((weight) => `${weight}%`));
});

test('표: 기준마다의 쏠림과 요청 하나가 찾는 샤드', () => {
  const orders = makeOrders();
  assert.equal(Math.round(orders.filter(({ seller }) => seller === 1).length / orders.length * 100), 9);
  const seen = ['day', 'seller', 'order', 'member', 'memberInNumber'].map((key) => judge(orders, key));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)),
    seen.map(({ hottest, single, visits }) => [`평균의 ${hottest.toFixed(1)}배`, `${single}%`, `${visits.toFixed(2)}개`]));
});

test('표: 재고가 모두 손님의 샤드에 있을 비율', () => {
  assert.deepEqual(book.experimentRows(1).map(([, rate]) => rate), [1, 2, 3].map((items) => `${(stockTogether(items) * 100).toFixed(1)}%`));
});

test('원고의 코드: 번호만 알아도 회원과 같은 샤드로 간다', async () => {
  const shardOfSlot = Array.from({ length: 1024 }, (_, slot) => slot % 8);
  const { makeOrderNo, shardFor, slotOf } = await book.evaluate('번호만으로 샤드 찾기', { hash, shardOfSlot }, ['makeOrderNo', 'shardFor', 'slotOf']);
  for (let memberId = 0; memberId < 2000; memberId += 1) {
    const orderNo = makeOrderNo(memberId, '202612', memberId + 1);
    assert.match(orderNo, /^202612-\d{4}-\d{8}$/);
    assert.equal(shardFor({ orderNo }), shardFor({ memberId }));
  }
  // 칸이 없는 앞 장의 번호는 엉뚱한 샤드로 보내지 않고 오류를 낸다
  assert.throws(() => shardFor({ orderNo: '202612235000' }), /옛 번호/);
  // 어디서 돌려도 같아야 하는 값
  assert.equal(slotOf(1), 568);
  assert.match(book.text, /회원 1의 칸은 568/);
  assert.equal(hash(1), 0xc4ca4238);
});
