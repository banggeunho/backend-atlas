import { createLfu, createLru, createRedisLfu, createSampledLru, createSieve } from './caches.mjs';
import { createRandom, createZipf } from './random.mjs';

export const SHOP = {
  products: 20_000, limit: 1_000, skew: 0.9,
  requests: 200_000, warmup: 20_000, batchAt: 100_000, batchPerRequest: 20,
};

export const POLICIES = {
  lru: (o) => createLru(o),
  sampled: (o) => createSampledLru(o),
  lfu: (o) => createLfu(o),
  lfuHalved: (o) => createLfu({ halveEvery: 10_000, ...o }),
  redisLfu: (o) => createRedisLfu(o),
  sieve: (o) => createSieve(o),
};

// 인기 순위의 k번째 상품을 겹치지 않는 번호로 바꾼다. shift가 다르면 인기 상품이 통째로 바뀐다.
const productAt = (rank, shift, products) => ((rank * 7_919 + shift) % products) + 1;

// 하루 손님 요청 18만 건이면 1분에 125건이다. 시간으로 횟수를 줄이는 Redis 모형만 쓴다.
// 손님의 요청만 센다. 배치의 요청은 원본 조회 수에 따로 적는다.
export const run = ({ policy, seed, batch = 'none', changeAt = Infinity, changeEvery = Infinity, perMinute = 125, cacheOptions = {}, shop = SHOP }) => {
  const nextRank = createZipf({ size: shop.products, skew: shop.skew, random: createRandom(seed) });
  let served = 0;
  const minute = () => Math.floor(served / perMinute);
  const cache = POLICIES[policy]({ limit: shop.limit, random: createRandom(seed + 1_000_003), minute, ...cacheOptions });
  const ranks = new Uint16Array(shop.requests);
  const hits = new Uint8Array(shop.requests);
  let scanned = batch === 'none' ? shop.products : 0;
  let batchMisses = 0;
  const lastBy = new Map(); // 상품마다 마지막으로 쓴 쪽
  const causes = new Array(shop.requests).fill(null); // 히트한 상품을 그 전에 마지막으로 쓴 쪽
  const readBatch = () => {
    for (let i = 0; i < shop.batchPerRequest && scanned < shop.products; i += 1) {
      scanned += 1;
      if (batch === 'cache') lastBy.set(scanned, '배치');
      batchMisses += batch === 'cache' && cache.touch(scanned) ? 0 : 1;
    }
  };
  for (let i = 0; i < shop.requests; i += 1) {
    served = i;
    if (i >= shop.batchAt) readBatch();
    const shift = (i >= changeAt ? 10_000 : 0) + Math.floor(i / changeEvery) * 3_571;
    ranks[i] = nextRank();
    const product = productAt(ranks[i], shift, shop.products);
    hits[i] = cache.touch(product) ? 1 : 0;
    if (hits[i]) causes[i] = lastBy.get(product);
    lastBy.set(product, i < shop.batchAt ? '배치 전 손님' : '배치 중 손님');
  }
  return { hits, ranks, causes, batchMisses, keys: cache.keys() };
};

export const rate = (hits, from, to) => {
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += hits[i];
  return sum / (to - from);
};
