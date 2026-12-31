// 까닭을 모르는 배송비 셈을 새로 쓰고, 손으로 고른 예·하루치 주문·만든 입력으로 다른 곳을 찾는다.
import assert from 'node:assert/strict';
import { seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/14-legacy');
const of = (title, scope, names) => book.evaluate(title, scope, names).catch(() => ({}));
export const { oldFee } = await of('아무도 건드리지 않는 배송비', {}, ['oldFee']);
export const { newFee } = await of('안내문을 보고 새로 쓴 배송비', {}, ['newFee']);
export const { answer, differ } = await of('두 셈의 답을 견준다', {}, ['answer', 'differ']);

export const BY_HAND = [
  { total: 10000, zip: '04524', weight: 1 },
  { total: 50000, zip: '04524', weight: 1 },
  { total: 10000, zip: '63100', weight: 1 },
  { total: 10000, zip: '04524', weight: 1, grade: 'VIP' },
  { total: 10000, zip: '04524', weight: 30 },
];
const zipOf = (n) => String(n).padStart(5, '0');
// 하루치 주문의 비율은 이야기로 정한 값이다. 매장에서 받는 주문에는 우편번호가 없다.
export const oneDay = (count, seed = 7) => {
  const random = seeded(seed);
  const often = (rate) => random() < rate;
  const between = (from, to) => from + Math.floor(random() * (to - from));
  return Array.from({ length: count }, () => {
    const zip = often(0.01) ? zipOf(between(63002, 63645)) : zipOf(between(1000, 62000));
    return {
      total: often(0.4) ? between(500, 2000) * 100 : between(50, 500) * 100,
      weight: often(0.005) ? between(21, 40) : between(1, 20),
      ...(often(0.02) ? {} : { zip }),
      ...(often(0.05) ? { grade: 'VIP' } : {}),
      ...(often(0.1) ? { coupon: 1000 } : {}),
    };
  });
};
// 경계와 드문 값을 고르게 섞은 입력
export const madeUp = (count, seed = 7) => {
  const random = seeded(seed);
  const from = (list) => list[Math.floor(random() * list.length)];
  const kept = (order) => Object.fromEntries(Object.entries(order).filter(([, value]) => value !== undefined));
  return Array.from({ length: count }, () => kept({
    total: from([0, 49999, 50000, 50001, 200000]),
    weight: from([1, 20, 21, 40]),
    zip: from([undefined, '04524', '62999', '63000', '63649', '63650', '63999']),
    grade: from([undefined, 'VIP']),
    coupon: from([undefined, 1000, 9000]),
  }));
};
const jeju = (o) => o.zip >= '63000' && o.zip < '63650';
export const KINDS = [
  ['5만 원 이상, 제주', (o) => o.grade !== 'VIP' && o.total >= 50000 && jeju(o) && o.weight <= 20],
  ['5만 원 이상, 무거운 짐', (o) => o.grade !== 'VIP' && o.total >= 50000 && o.weight > 20],
  ['VIP, 무거운 짐', (o) => o.grade === 'VIP' && o.weight > 20],
  ['우편번호가 없음', (o) => o.zip === undefined && o.grade !== 'VIP' && o.total < 50000],
  ['63650번부터', (o) => o.zip >= '63650' && o.grade !== 'VIP' && o.total < 50000],
];
export const found = (orders) => {
  const different = orders.filter((o) => differ(o, oldFee, newFee));
  const counts = KINDS.map(([, is]) => different.filter(is).length);
  assert.equal(counts.reduce((a, b) => a + b, 0), different.length);
  return counts;
};
export const T1 = () => {
  const columns = [BY_HAND, oneDay(20000), madeUp(20000)].map(found);
  return KINDS.map(([name], i) => [name, ...columns.map((counts) => (counts[i] ? `${counts[i].toLocaleString('en-US')}건` : '없음'))]);
};
