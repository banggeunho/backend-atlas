// 상품의 분류 하나를 고친 뒤 날마다·분류마다의 매출 가운데 어디를 다시 세야 맞는지 견준다. 주문은 정한 씨앗으로 만든다.
import { n, seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/09-affected');
export const [DAYS, PRODUCTS, CATEGORIES] = [31, 500, 40];
export const TARGET = 2;
export const categoryOf = (product) => product % CATEGORIES;
export const makeOrders = () => {
  const random = seeded(21);
  return Array.from({ length: 3_000 }, () => ({ product: Math.floor(random() * PRODUCTS), day: 1 + Math.floor(random() * DAYS), amount: 1 + Math.floor(random() * 50) }));
};
const key = (day, category) => `${day} ${category}`;
const count = (orders, category) => {
  const sums = new Map();
  for (const { product, day, amount } of orders) { const group = key(day, category(product)); sums.set(group, (sums.get(group) ?? 0) + amount); }
  return sums;
};
const wrong = (table, truth) => [...new Set([...table.keys(), ...truth.keys()])].filter((group) => (table.get(group) ?? 0) !== (truth.get(group) ?? 0)).length;
/** 고른 묶음만 원본에서 다시 센 값으로 바꾼다 */
const recount = (table, groups, truth) => { const next = new Map(table); for (const group of groups) next.set(group, truth.get(group) ?? 0); return next; };
const load = async () => (await book.evaluate('다시 셀 묶음 찾기', {}, ['affected'])).affected;

export const affectedGroups = async (orders = makeOrders()) => (await load())(orders, { id: TARGET, before: categoryOf(TARGET), after: 1 });
export const T1 = async () => {
  const orders = makeOrders();
  const [before, after] = [categoryOf(TARGET), 1];
  const table = count(orders, categoryOf);
  const truth = count(orders, (product) => (product === TARGET ? after : categoryOf(product)));
  const both = await affectedGroups(orders);
  const ways = {
    '다시 세지 않음': [],
    '고친 날의 묶음만': [key(DAYS, before), key(DAYS, after)],
    '새 분류의 묶음만': [...both].filter((group) => group.endsWith(` ${after}`)),
    '고치기 전과 후의 묶음': [...both],
    '한 달 전부': [...new Set([...table.keys(), ...truth.keys()])],
  };
  return Object.entries(ways).map(([way, groups]) => [way, `${n(groups.length)}개`, `${wrong(recount(table, groups, truth), truth)}개`]);
};
export const T2 = async () => {
  const affected = await load();
  const orders = makeOrders();
  const total = DAYS * CATEGORIES;
  return [1, 10, 50, 200].map((changed) => {
    const groups = new Set();
    for (let id = 0; id < changed; id += 1) for (const group of affected(orders, { id, before: categoryOf(id), after: (categoryOf(id) + 3) % CATEGORIES })) groups.add(group);
    return [`${changed}개`, `${n(groups.size)}개`, `${Math.round((groups.size / total) * 100)}%`];
  });
};
