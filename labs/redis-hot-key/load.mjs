// 상품 1만 개의 조회. 씨앗이 같으면 같은 순서로 나온다.
export const HOT = 'product:42';
const PRODUCTS = 10_000;
export const randomOf = (seed) => { // mulberry32
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
};
const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
export const valueOf = (random, bytes) => Array.from({ length: bytes }, () => letters[Math.floor(random() * letters.length)]).join('');
export const products = Array.from({ length: PRODUCTS }, (_, i) => `product:${i + 1}`);
const cold = products.filter((key) => key !== HOT);
export const pick = (random, list = cold) => list[Math.floor(random() * list.length)];
// share만큼은 핫키, 나머지는 고르게
export const requests = (count, share, random) => Array.from({ length: count }, () => (random() < share ? HOT : pick(random)));

export const inTurns = async (items, work, size = 200) => {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map((item, k) => work(item, i + k)));
};
export const fill = async (client, keys, make) => inTurns(keys, (key) => client.set(key, make(key)), 500);
