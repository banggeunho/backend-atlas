// 회원으로 나눈 여덟 샤드에서 전체의 최근 주문과 많이 판 판매자를 모은다.
import { seeded } from '../cap-common/random.mjs';
import { hash } from '../split-common/hash.mjs';

export const SHARDS = 8;
const [ORDERS, MEMBERS, SELLERS] = [200_000, 50_000, 20_000];

export const newestFirst = (a, b) => b.at - a.at || b.id - a.id;
export const makeShards = (seed = 5) => {
  const random = seeded(seed);
  const shards = Array.from({ length: SHARDS }, () => []);
  for (let id = 1; id <= ORDERS; id += 1) {
    const member = 1 + Math.floor(random() * MEMBERS);
    // 순위가 내려갈수록 조금씩 적게 판다.
    const seller = 1 + Math.floor(SELLERS * random() ** 1.6);
    // 1초에 여러 건이 들어와 시각이 같은 주문이 있다.
    shards[hash(member) % SHARDS].push({ id, at: Math.floor(id / 7), seller });
  }
  shards.forEach((shard) => shard.sort(newestFirst));
  return shards;
};

// 샤드가 보낸 행을 세는 조회
export const counting = (rows) => {
  const shard = {
    sent: 0,
    recent: async ({ before, size }) => {
      const from = before ? rows.findIndex((row) => newestFirst(before, row) < 0) : 0;
      const page = from < 0 ? [] : rows.slice(from, from + size);
      shard.sent += page.length;
      return page;
    },
    first: async (count) => { shard.sent += Math.min(count, rows.length); return rows.slice(0, count); },
  };
  return shard;
};

export const byOffset = async (shards, page, size) => {
  const lists = await Promise.all(shards.map((shard) => shard.first(page * size)));
  return lists.flat().sort(newestFirst).slice((page - 1) * size, page * size);
};

const countBy = (rows) => rows.reduce((map, { seller }) => map.set(seller, (map.get(seller) ?? 0) + 1), new Map());
const top = (map, n) => [...map].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, n);
// 샤드마다 많이 판 몇 곳만 받아 더할 때, 진짜 열 곳을 얼마나 맞히나
export const topSellers = (shards, each, n = 10) => {
  const truth = top(countBy(shards.flat()), n);
  const merged = new Map();
  shards.forEach((rows) => top(countBy(rows), each).forEach(([seller, count]) => merged.set(seller, (merged.get(seller) ?? 0) + count)));
  const seen = new Map(top(merged, n));
  return { sameSellers: truth.filter(([seller]) => seen.has(seller)).length, sameCounts: truth.filter(([seller, count]) => seen.get(seller) === count).length };
};
