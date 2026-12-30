// 기본 키의 순서대로 64구간으로 잘라 여덟 노드에 나눠 둔 DB를 흉내 낸다.
import { mean, seeded } from '../cap-common/random.mjs';
import { hash } from '../split-common/hash.mjs';

export const [NODES, RANGES, BUCKETS] = [8, 64, 16];
const [OLD, FRESH, MEMBERS] = [200_000, 10_000, 20_000];
const pad = (n, size = 10) => String(n).padStart(size, '0');
const hex = (value) => hash(value).toString(16).padStart(8, '0');

export const KEYS = {
  inOrder: ({ no }) => pad(no),
  random: ({ no }) => `${hex(`uuid-${no}`)}/${pad(no)}`,
  memberFirst: ({ no, member }) => `${pad(member)}/${pad(no)}`,
  bucketFirst: ({ no }) => `${pad(hash(no) % BUCKETS, 2)}/${pad(no)}`,
};

const makeOrders = (seed = 5) => {
  const random = seeded(seed);
  return Array.from({ length: OLD + FRESH }, (_, i) => ({ no: i + 1, member: 1 + Math.floor(random() * MEMBERS) }));
};

// 지금 있는 행이 구간마다 같은 수가 되도록 자른 경계
const cut = (keys) => {
  const sorted = [...keys].sort();
  return Array.from({ length: RANGES - 1 }, (_, i) => sorted[Math.floor((i + 1) * sorted.length / RANGES)]);
};
const rangeOf = (bounds, key) => {
  let [low, high] = [0, bounds.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    [low, high] = key < bounds[middle] ? [low, middle] : [middle + 1, high];
  }
  return low;
};
// 이웃한 구간이 늘 같은 노드에 놓이지 않도록 섞되, 노드마다 같은 수를 맡긴다.
const placed = Array.from({ length: RANGES }, (_, range) => range)
  .sort((a, b) => hash(`range-${a}`) - hash(`range-${b}`))
  .reduce((nodes, range, i) => nodes.with(range, i % NODES), Array(RANGES).fill(0));
const distinct = (list) => new Set(list).size;

export const judge = (name) => {
  const keyOf = KEYS[name];
  const orders = makeOrders();
  const [old, fresh] = [orders.slice(0, OLD), orders.slice(OLD)];
  const bounds = cut(old.map(keyOf));
  const at = (order) => rangeOf(bounds, keyOf(order));
  const nodes = Array(NODES).fill(0);
  fresh.forEach((order) => { nodes[placed[at(order)]] += 1; });
  const lists = new Map();
  old.forEach((order) => lists.set(order.member, [...(lists.get(order.member) ?? []), at(order)]));
  return {
    hottest: Math.round(Math.max(...nodes) / FRESH * 100),
    list: mean([...lists.values()].map(distinct)).toFixed(1),
    recent: distinct(old.slice(-1000).map(at)),
  };
};
