import { crc16, hash32 } from './hash.mjs';

export const SLOTS = 16_384;
const names = (count, seed) => Array.from({ length: count }, (_, i) => `${seed}-cache-${i}`);

export const byModulo = (count) => (key) => hash32(key) % count;
// ring.mjs(본문의 코드)와 같은 규칙이다. 해시를 기억해 여러 번 셀 때 빠르다.
export const byRing = (count, spots, seed) => {
  const ring = names(count, seed)
    .flatMap((name) => Array.from({ length: spots }, (_, i) => ({ at: hash32(`${name}#${i}`), name })))
    .sort((a, b) => a.at - b.at);
  const firstFrom = (at, low, high) => {
    if (low === high) return low % ring.length;
    const mid = (low + high) >> 1;
    return ring[mid].at < at ? firstFrom(at, mid + 1, high) : firstFrom(at, low, mid);
  };
  return (key) => ring[firstFrom(hash32(key), 0, ring.length)].name;
};
export const byRendezvous = (count, seed) => (key) => {
  const scores = names(count, seed).map((name) => hash32(`${name}|${key}`));
  return scores.indexOf(Math.max(...scores));
};

// 슬롯을 이어진 구간으로 고르게 나눈다.
export const evenOwners = (count, slots = SLOTS) =>
  Array.from({ length: slots }, (_, slot) => Math.floor((slot * count) / slots));

// 새 서버가 자기 몫만큼, 가장 많이 맡은 서버에서 하나씩 넘겨받는다. 다른 슬롯은 그대로다.
export const addOwner = (owners) => {
  const count = Math.max(...owners) + 1;
  const next = [...owners];
  const held = Array.from({ length: count }, (_, s) => owners.flatMap((o, slot) => (o === s ? [slot] : [])));
  for (let i = 0; i < Math.floor(owners.length / (count + 1)); i += 1) {
    const most = held.reduce((a, b) => (b.length > a.length ? b : a));
    next[most.pop()] = count;
  }
  return next;
};
// 해시 태그가 없는 키만 다룬다.
export const bySlot = (owners) => (key) => owners[crc16(key) % owners.length];

export const movedShare = (keys, before, after) => keys.filter((k) => before(k) !== after(k)).length / keys.length;

export const loadsOf = (keys, place, weightOf = () => 1) => {
  const loads = new Map();
  for (const key of keys) {
    const server = place(key);
    loads.set(server, (loads.get(server) ?? 0) + weightOf(key));
  }
  return loads;
};
export const busiestShare = (keys, place, weightOf) => {
  const loads = [...loadsOf(keys, place, weightOf).values()];
  return Math.max(...loads) / loads.reduce((a, b) => a + b, 0);
};
