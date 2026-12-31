// 환불 코드에 심은 버그를 손으로 고른 순서와 만들어 낸 순서로 찾는다.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const fc = await import(createRequire(new URL('../code-common/package.json', import.meta.url)).resolve('fast-check'));
const book = openChapter('code-structure/12-property');
export const PRICES = [10000, 20000, 30000];
const of = (title, scope, names) => book.evaluate(title, scope, names).catch(() => ({}));
export const { makeOrder } = await of('취소를 요청하고, 승인하고, 물린다', {}, ['makeOrder']);
export const { exact, within } = await of('언제나 지켜야 할 두 가지', {}, ['exact', 'within']);
// 물릴 수 있는 것은 요청만 한 물건이다.
export const makeFixed = (prices) => {
  const order = makeOrder(prices);
  const { withdraw } = order;
  return Object.assign(order, { withdraw: (i) => { if (order.lines[i].state === 'asked') withdraw(i); } });
};
export const breaks = (acts, rule, make = makeOrder) => {
  const order = make(PRICES);
  return acts.some(([name, i]) => { order[name](i); return !rule(order); });
};
const ONE = [['ask', 0], ['approve', 0]];
export const BY_HAND = [
  ONE,
  [...ONE, ...ONE],
  [['ask', 0], ['withdraw', 0], ...ONE],
  PRICES.flatMap((_, i) => [['ask', i], ['approve', i]]),
];
const NAMES = ['ask', 'approve', 'withdraw'];
export const madeUp = (count, length, seed = 7) => {
  const random = seeded(seed);
  const pick = (n) => Math.floor(random() * n);
  return Array.from({ length: count }, () => Array.from({ length }, () => [NAMES[pick(3)], pick(3)]));
};
const count = (lists, rule) => `${lists.filter((acts) => breaks(acts, rule)).length}개`;
export const T1 = () => [
  ['손으로 고른 순서 4개', count(BY_HAND, within), count(BY_HAND, exact)],
  ...[5, 10, 20, 40].map((length) => {
    const lists = madeUp(1000, length);
    return [`만든 순서 1,000개, ${length}번씩`, count(lists, within), count(lists, exact)];
  }),
];
const KO = { ask: '요청', approve: '승인', withdraw: '물림' };
const acts = fc.array(fc.tuple(fc.constantFrom(...NAMES), fc.nat(2)), { maxLength: 40, size: 'max' });
// 도구는 실패한 순서를 오류의 글로 알려 준다. '- '로 시작하는 첫 줄이 처음 실패한 순서다.
export const shrink = async (rule, seed = 7) => {
  const property = fc.property(acts, (list) => !breaks(list, rule));
  const failed = await fc.assert(property, { seed, numRuns: 1000, verbose: 1 }).then(() => null, (error) => error.message.split('\n'));
  const parsed = (mark) => JSON.parse(failed.find((line) => line.startsWith(mark)).slice(mark.length))[0];
  return { first: parsed('- '), last: parsed('Counterexample: ') };
};
export const T2 = () => Promise.all([['낸 돈을 넘지 않음', within], ['취소된 값과 같음', exact]].map(async ([name, rule]) => {
  const { first, last } = await shrink(rule);
  return [name, `${first.length}번`, `${last.length}번`, last.length > 4 ? '요청·승인·물림을 되풀이' : last.map(([act]) => KO[act]).join(', ')];
}));
export async function runTests(title, scope) {
  const works = [];
  await book.evaluate(title, { assert, fc, exact, within, ...scope, test: (name, work) => works.push(work) }, []);
  for (const work of works) await work();
  return works.length;
}
