// 있는 상품 번호를 담은 필터를 DB 앞에 둔다. 키가 없어도 0을 돌려주는 Redis의 동작을 그대로 흉내 낸다.
import { createFilter } from './book-code.mjs';
import { bitsFor, hashCount } from './theory.mjs';

export const createCache = () => {
  const keys = new Map();
  const reserve = (key, capacity, rate) => keys.set(key, createFilter(bitsFor(capacity, rate), hashCount(rate)));
  return {
    reserve,
    exists: (key) => keys.has(key),
    maybeHas: (key, id) => keys.get(key)?.maybeHas(id) ?? false,
    // BF.ADD: 키가 없으면 빈 필터를 새로 만든다
    add: (key, id) => { if (!keys.has(key)) reserve(key, 100, 0.01); keys.get(key).add(id); },
    // BF.INSERT NOCREATE: 키가 없으면 넣지 않는다
    addIfReady: (key, id) => { keys.get(key)?.add(id); return keys.has(key); },
    rename: (from, to) => { keys.set(to, keys.get(from)); keys.delete(from); },
    evict: (key) => keys.delete(key),
  };
};

export const ASK = {
  trustZero: (cache, id) => cache.maybeHas('shop', id),
  checkKey: (cache, id) => !cache.exists('shop') || cache.maybeHas('shop', id),
};

// 상품마다 물어 404를 받은 수와 DB까지 간 수
export const visit = ({ cache, ids, inDb, ask }) => {
  const toDb = ids.filter((id) => ASK[ask](cache, id));
  const found = toDb.filter((id) => inDb.has(id)).length;
  return { db: toDb.length, wrong404: ids.filter((id) => inDb.has(id)).length - found };
};
