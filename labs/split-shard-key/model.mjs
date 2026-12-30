// 주문을 여덟 샤드에 담고, 기준마다 쓰기의 쏠림과 요청 하나가 찾는 샤드의 수를 센다.
import { seeded } from '../cap-common/random.mjs';
import { hash } from '../split-common/hash.mjs';

export const SHARDS = 8;
const [ORDERS, MEMBERS, SELLERS] = [200_000, 50_000, 2_000];
// 하루에 부르는 비율. 저장보다 조회가 훨씬 많다.
export const MIX = { save: 5, myOrders: 40, oneOrder: 45, sellerToday: 10 };

// 1등 판매자가 가장 많이 팔고, 순위가 내려갈수록 줄어든다.
const pickSeller = (random) => Math.min(SELLERS, Math.floor(SELLERS ** random()));

export const makeOrders = (seed = 7) => {
  const random = seeded(seed);
  return Array.from({ length: ORDERS }, (_, i) => ({ no: i + 1, member: 1 + Math.floor(random() * MEMBERS), seller: pickSeller(random), day: 1 + Math.floor(i / (ORDERS / 30)) }));
};

const share = (list, total) => Math.max(...list) / (total / SHARDS);
const tally = (orders, shardOf) => orders.reduce((counts, order) => { counts[shardOf(order)] += 1; return counts; }, Array(SHARDS).fill(0));

export const KEYS = {
  member: { shardOf: ({ member }) => hash(member) % SHARDS, one: ['save', 'myOrders'] },
  order: { shardOf: ({ no }) => hash(no) % SHARDS, one: ['save', 'oneOrder'] },
  seller: { shardOf: ({ seller }) => hash(seller) % SHARDS, one: ['save', 'sellerToday'] },
  // 날짜로 나누면 오늘의 저장이 모두 한 샤드로 간다.
  day: { shardOf: ({ day }) => day % SHARDS, one: ['save', 'sellerToday'] },
  // 회원으로 나누되 주문 번호에 회원의 칸을 넣어 번호만으로도 찾는다.
  memberInNumber: { shardOf: ({ member }) => hash(member) % SHARDS, one: ['save', 'myOrders', 'oneOrder'] },
};

export const judge = (orders, name) => {
  const { shardOf, one } = KEYS[name];
  const today = orders.filter(({ day }) => day === 30);
  const single = Object.entries(MIX).filter(([kind]) => one.includes(kind)).reduce((sum, [, weight]) => sum + weight, 0);
  return { hottest: share(tally(today, shardOf), today.length), single, visits: (single + (100 - single) * SHARDS) / 100 };
};

// 주문 하나에 상품이 몇 가지 들었을 때, 회원의 샤드에 재고까지 모두 있을 비율
export const stockTogether = (items, tries = 100_000, seed = 11) => {
  const random = seeded(seed);
  let together = 0;
  for (let i = 0; i < tries; i += 1) {
    const home = Math.floor(random() * SHARDS);
    if (Array.from({ length: items }, () => Math.floor(random() * SHARDS)).every((shard) => shard === home)) together += 1;
  }
  return together / tries;
};
