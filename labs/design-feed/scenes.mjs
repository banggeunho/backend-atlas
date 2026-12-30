// 상품 피드를 조각으로 나누고 바뀐 상품이 든 조각만 다시 만들 때 조각의 수와 쓰는 양을 센다. 상품은 100만 개로 줄여 셈한다.
import { seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('system-design/05-feed');
const PRODUCTS = 1_000_000;
const PER_BRAND = 1_000;
const percent = (part, whole) => { const value = (part / whole) * 100; return `${value < 1 ? Math.round(value * 100) / 100 : Math.round(value)}%`; };
const spread = (count) => { const random = seeded(2); return Array.from({ length: count }, () => Math.floor(random() * PRODUCTS)); };
const CHANGES = [
  ['여기저기 100개', spread(100)],
  ['여기저기 1만 개 (1%)', spread(10_000)],
  ['브랜드 하나의 1,000개', Array.from({ length: PER_BRAND }, (_, index) => 7 * PER_BRAND + index)],
];
export const T1 = async () => {
  const { dirtyParts } = await book.evaluate('다시 만들 조각 고르기', {}, ['dirtyParts']);
  return CHANGES.map(([name, ids]) => [name, ...[100, 1_000, 10_000].map((parts) => percent(dirtyParts(ids, PRODUCTS / parts).size, parts))]);
};
/** 목록을 마지막에 바꾸면, 만드는 도중 어느 때 읽어도 조각의 판이 섞이지 않는다 */
export const mixed = async () => {
  const { publish } = await book.evaluate('목록을 마지막에 바꾸기', {}, ['publish']);
  const files = new Map([['a-1', 1], ['b-1', 1], ['list', ['a-1', 'b-1']]]);
  const seen = [];
  const look = () => seen.push(files.get('list').map((name) => files.get(name)).join(','));
  const store = { put: async (name, value) => { files.set(name, value); look(); } };
  await publish(store, new Map([['a-2', 2], ['b-2', 2]]), ['a-2', 'b-2']);
  return [...new Set(seen)];
};
