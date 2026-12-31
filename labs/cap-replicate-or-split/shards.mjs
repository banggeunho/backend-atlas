// 판매자 2만 곳의 주문. 큰 곳일수록 많이 팔린다(순위에 반비례).
import { createHash } from 'node:crypto';

const SELLERS = 20_000;
const weights = Array.from({ length: SELLERS }, (_, i) => 1 / (i + 1) ** 0.9);
const total = weights.reduce((sum, one) => sum + one, 0);
export const share = weights.map((one) => one / total);

const hash = (text) => createHash('md5').update(text).digest().readUInt32BE(0);
export const bySeller = (seller, shards) => hash(`seller-${seller}`) % shards;

// 조각마다의 몫. 가장 큰 곳을 여러 조각에 나눠 담을 수도 있다
export const shardLoads = (shards, { spread = 0 } = {}) => {
  const loads = Array(shards).fill(0);
  share.forEach((one, seller) => {
    if (seller < spread) return void loads.forEach((_, i) => { loads[i] += one / shards; });
    loads[bySeller(seller, shards)] += one;
  });
  return loads;
};
