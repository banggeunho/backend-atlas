// 하는 일이 같은 고침 셋과 버그 넷을 만들어, 원고의 두 테스트가 어떻게 답하는지 본다.
import assert from 'node:assert/strict';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/09-test-value');
const RIGHT = {
  discount: (sum, rate) => Math.round((sum * (100 - rate)) / 100),
  shipping: (paid) => (paid >= 30000 ? 0 : 3000),
  total: ({ sum, rate }, parts) => { const paid = parts.discount(sum, rate); return paid + parts.shipping(paid); },
};
export const SAME = [
  ['할인을 합계 안으로 합침', { total: ({ sum, rate }, parts) => { const paid = Math.round((sum * (100 - rate)) / 100); return paid + parts.shipping(paid); } }],
  ['인자를 묶어 넘김', { discount: ({ sum, rate }) => RIGHT.discount(sum, rate), total: (cart, parts) => { const paid = parts.discount(cart); return paid + parts.shipping(paid); } }],
  ['할인이 없으면 부르지 않음', { total: ({ sum, rate }, parts) => { const paid = rate ? parts.discount(sum, rate) : sum; return paid + parts.shipping(paid); } }],
];
export const BUGS = [
  ['할인을 더함', { discount: (sum, rate) => Math.round((sum * (100 + rate)) / 100) }],
  ['3만 원 정각에 배송비를 받음', { shipping: (paid) => (paid > 30000 ? 0 : 3000) }],
  ['1원 아래를 버림', { discount: (sum, rate) => Math.floor((sum * (100 - rate)) / 100) }],
  ['배송비를 더하지 않음', { total: ({ sum, rate }, parts) => { const paid = parts.discount(sum, rate); parts.shipping(paid); return paid; } }],
];
export async function passes(title, change = {}) {
  const works = [];
  await book.evaluate(title, { assert, shop: { ...RIGHT, ...change }, test: (name, work) => works.push(work) }, []);
  try { for (const work of works) await work(); return works.length > 0; } catch (error) {
    if (error instanceof assert.AssertionError || error instanceof TypeError) return false;
    throw error;
  }
}
const both = async (change) => [await passes('부른 방법을 보는 테스트', change), await passes('결과를 보는 테스트', change)];
export const T1 = async () => Promise.all(SAME.map(async ([label, change]) => [label, ...(await both(change)).map((ok) => (ok ? '통과' : '깨짐'))]));
export const T2 = async () => Promise.all(BUGS.map(async ([label, change]) => [label, ...(await both(change)).map((ok) => (ok ? '놓침' : '잡음'))]));
