// 표를 옮기는 방법만 다른 해시 테이블 모형. 버킷 수만큼 차면 두 배로 늘린다(Redis dict의 규칙).
const FIRST_BUCKETS = 4;
const EMPTY_VISITS = 10; // Redis dict: 한 단계에서 건너뛰는 빈 버킷의 상한

// 32비트 숫자를 뒤섞는 마무리 함수 두 가지(murmur3, xxHash32).
const mixers = {
  murmur3: (value) => {
    let h = value >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  },
  xxhash: (value) => {
    let h = value >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca77);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae3d);
    return (h ^ (h >>> 16)) >>> 0;
  },
};
export const MIXERS = Object.keys(mixers);

// 시드를 그대로 XOR하면 이웃한 번호끼리 자리만 바뀐다. 한 번 섞은 값을 써서 키의 모음 자체를 멀리 옮긴다.
export const createHash = (seed, mixer = 'murmur3') => {
  const mix = mixers[mixer];
  const salt = mix(seed + 0x9e3779b9);
  return (key) => mix(key ^ salt);
};

const emptyTable = (buckets) => ({ slots: new Array(buckets).fill(null), used: 0 });

const put = (table, key, hash) => {
  const at = hash(key) & (table.slots.length - 1);
  table.slots[at] = { key, next: table.slots[at] };
  table.used += 1;
};

const has = (table, key, hash) => {
  let entry = table.slots[hash(key) & (table.slots.length - 1)];
  while (entry && entry.key !== key) entry = entry.next;
  return entry !== null;
};

const chainOf = (entry) => {
  const keys = [];
  for (let e = entry; e; e = e.next) keys.push(e.key);
  return keys;
};

export const createTable = ({ hash, stepwise }) => {
  let main = emptyTable(FIRST_BUCKETS);
  let target = null;
  let cursor = 0;

  const moveBucket = (at) => {
    const keys = chainOf(main.slots[at]);
    main.slots[at] = null;
    main.used -= keys.length;
    keys.forEach((key) => put(target, key, hash));
    return keys.length;
  };

  const finish = () => {
    main = target;
    target = null;
  };

  const skipEmpty = () => {
    let visits = EMPTY_VISITS;
    while (main.slots[cursor] === null && visits > 0) {
      cursor += 1;
      visits -= 1;
    }
    return visits > 0;
  };

  const moveNext = () => (skipEmpty() ? moveBucket(cursor++) : 0);

  // Redis 8의 규칙: 요청한 키가 걸리는 옛 버킷에 키가 있으면 그 버킷을, 비었으면 앞에서부터 옮긴다.
  const step = (key) => {
    if (!target) return 0;
    const visited = hash(key) & (main.slots.length - 1);
    const moved = visited >= cursor && main.slots[visited] ? moveBucket(visited) : moveNext();
    if (main.used === 0) finish();
    return moved;
  };

  const moveAll = () => {
    let moved = 0;
    while (target) {
      moved += moveNext();
      if (main.used === 0) finish();
    }
    return moved;
  };

  const growIfFull = () => {
    if (target || main.used < main.slots.length) return;
    target = emptyTable(main.slots.length * 2);
    cursor = 0;
  };

  return {
    // 넣으면서 옮긴 키의 수를 돌려준다.
    add(key) {
      const before = step(key);
      growIfFull();
      const moved = before + (stepwise ? 0 : moveAll());
      put(target ?? main, key, hash);
      return moved;
    },
    // Redis는 찾을 때도 버킷 하나를 옮긴다.
    find(key) {
      step(key);
      return this.has(key);
    },
    keys: () => ({ main: main.slots.flatMap(chainOf), target: target?.slots.flatMap(chainOf) ?? [] }),
    has: (key) => has(main, key, hash) || (target !== null && has(target, key, hash)),
    moving: () => target !== null,
    buckets: () => ({ main: main.slots.length, target: target?.slots.length ?? 0 }),
  };
};
