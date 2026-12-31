// 가득 찼을 때 버리는 규칙만 다른 캐시들. touch는 있었으면 true, 없어서 새로 넣었으면 false를 돌려준다.
export const createLru = ({ limit }) => {
  const items = new Map();
  return {
    touch(key) {
      const hit = items.delete(key);
      items.set(key, true);
      if (items.size > limit) items.delete(items.keys().next().value);
      return hit;
    },
    keys: () => [...items.keys()],
  };
};

// 가득 차면 무작위로 뽑은 sample개 가운데 가장 오래 쓰지 않은 것을 버린다. Redis의 후보 목록은 흉내 내지 않는다.
export const createSampledLru = ({ limit, random, sample = 5 }) => {
  const places = new Map();
  const slots = [];
  let clock = 0;
  const pick = () => Math.floor(random() * slots.length);
  const oldest = () => {
    let best = pick();
    for (let i = 1; i < sample; i += 1) {
      const other = pick();
      if (slots[other].at < slots[best].at) best = other;
    }
    return best;
  };
  const place = (key) => {
    if (slots.length < limit) return slots.length;
    const at = oldest();
    places.delete(slots[at].key);
    return at;
  };
  return {
    touch(key) {
      clock += 1;
      const at = places.get(key);
      if (at !== undefined) {
        slots[at].at = clock;
        return true;
      }
      const free = place(key);
      slots[free] = { key, at: clock };
      places.set(key, free);
      return false;
    },
    keys: () => [...places.keys()],
  };
};

// 횟수가 가장 적은 것을 버린다. 같으면 가장 오래 쓰지 않은 것을 버린다.
// halveEvery를 주면 그만큼 요청이 올 때마다 모든 횟수를 절반으로 줄인다. 횟수가 같아져도 쓴 순서는 지킨다.
export const createLfu = ({ limit, halveEvery = Infinity }) => {
  const counts = new Map();
  const usedAt = new Map();
  let groups = new Map();
  let least = 1;
  let clock = 0;
  const join = (key, count) => {
    counts.set(key, count);
    if (!groups.has(count)) groups.set(count, new Set());
    groups.get(count).add(key);
  };
  const leave = (key, count) => {
    const group = groups.get(count);
    group.delete(key);
    if (group.size === 0) groups.delete(count);
  };
  const evict = () => {
    while (!groups.has(least)) least += 1;
    const [key] = groups.get(least);
    leave(key, least);
    counts.delete(key);
    usedAt.delete(key);
  };
  const halve = () => {
    const byAge = [...counts].sort(([a], [b]) => usedAt.get(a) - usedAt.get(b));
    groups = new Map();
    for (const [key, count] of byAge) join(key, Math.max(1, count >> 1));
    least = 1;
  };
  return {
    touch(key) {
      clock += 1;
      if (clock % halveEvery === 0) halve();
      const count = counts.get(key);
      if (count !== undefined) {
        usedAt.set(key, clock);
        leave(key, count);
        join(key, count + 1);
        return true;
      }
      if (counts.size === limit) evict();
      usedAt.set(key, clock);
      join(key, 1);
      least = 1;
      return false;
    },
    keys: () => [...counts.keys()],
  };
};

// SIEVE(NSDI 2024): 쓰였다는 표시만 하고 자리는 옮기지 않는다. 손이 오래된 쪽에서 새 쪽으로 가며 표시를 지운다.
export const createSieve = ({ limit }) => {
  const items = new Map();
  let newest = null;
  let oldest = null;
  let hand = null;
  const unlink = (item) => {
    if (item.newer) item.newer.older = item.older;
    else newest = item.older;
    if (item.older) item.older.newer = item.newer;
    else oldest = item.newer;
  };
  const evict = () => {
    let item = hand ?? oldest;
    while (item.visited) {
      item.visited = false;
      item = item.newer ?? oldest;
    }
    hand = item.newer;
    unlink(item);
    items.delete(item.key);
  };
  return {
    touch(key) {
      const found = items.get(key);
      if (found) {
        found.visited = true;
        return true;
      }
      if (items.size === limit) evict();
      const item = { key, visited: false, older: newest, newer: null };
      if (newest) newest.newer = item;
      else oldest = item;
      newest = item;
      items.set(key, item);
      return false;
    },
    keys: () => [...items.keys()],
  };
};

const POOL_SIZE = 16;
const FIRST_COUNT = 5;
const LOG_FACTOR = 10;

// Redis 8.12의 allkeys-lfu를 옮긴 규칙: 표본 5개, 후보 16개, 확률로 세는 8비트 횟수, 시간으로 줄이기.
// minute는 지금 몇 분째인지 돌려준다. decayMinutes마다 1씩 줄인다.
export const createRedisLfu = ({ limit, random, minute, decayMinutes = 1, sample = 5 }) => {
  const places = new Map();
  const slots = [];
  const pool = []; // 횟수가 많은 것부터. 마지막이 가장 먼저 버릴 후보다.
  const countNow = (slot) => Math.max(0, slot.count - Math.floor((minute() - slot.at) / decayMinutes));
  const grown = (count) => {
    const chance = 1 / (Math.max(0, count - FIRST_COUNT) * LOG_FACTOR + 1);
    return count < 255 && random() < chance ? count + 1 : count;
  };
  const offer = (slot) => {
    const count = countNow(slot);
    if (pool.length === POOL_SIZE && pool[0].count <= count) return;
    const at = pool.findIndex((c) => c.count <= count);
    pool.splice(at === -1 ? pool.length : at, 0, { key: slot.key, count });
    if (pool.length > POOL_SIZE) pool.shift();
  };
  const evict = () => {
    for (;;) {
      for (let i = 0; i < sample; i += 1) offer(slots[Math.floor(random() * slots.length)]);
      while (pool.length > 0) {
        const at = places.get(pool.pop().key);
        if (at !== undefined) return at;
      }
    }
  };
  const place = () => {
    if (slots.length < limit) return slots.length;
    const at = evict();
    places.delete(slots[at].key);
    return at;
  };
  return {
    touch(key) {
      const found = slots[places.get(key)];
      if (found) {
        found.count = grown(countNow(found));
        found.at = minute();
        return true;
      }
      const at = place();
      slots[at] = { key, count: FIRST_COUNT, at: minute() };
      places.set(key, at);
      return false;
    },
    keys: () => [...places.keys()],
  };
};
