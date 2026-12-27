// 정렬된 배열과 B-tree에서 찾고 넣을 때의 횟수를 센다. 배열의 i번째 값은 i로 보아 큰 배열을 만들지 않는다.

// 넣을 자리(값이 target 이상인 첫 칸)를 이진 탐색으로 찾으며 비교한 칸을 돌려준다.
export const probes = (size, target) => {
  const seen = [];
  let low = 0;
  let high = size;
  while (low < high) {
    const mid = (low + high) >>> 1;
    seen.push(mid);
    if (mid < target) low = mid + 1;
    else high = mid;
  }
  return seen;
};

export const searchArray = (size, perPage, target) => {
  const seen = probes(size, target);
  return { compares: seen.length, pages: new Set(seen.map((i) => Math.floor(i / perPage))).size };
};

// 잎부터 맨 위까지 층마다 필요한 페이지 수
export const levels = (size, perPage) => {
  const counts = [Math.ceil(size / perPage)];
  while (counts.at(-1) > 1) counts.push(Math.ceil(counts.at(-1) / perPage));
  return counts;
};

export const searchTree = (size, perPage, target) => {
  const counts = levels(size, perPage);
  const entries = [size, ...counts.slice(0, -1)];
  const compares = entries.map((total, level) => {
    const slot = Math.floor(target / perPage ** level);
    const start = Math.floor(slot / perPage) * perPage;
    const inPage = Math.min(perPage, total - start);
    return probes(inPage, slot - start).length;
  });
  return { compares: compares.reduce((a, b) => a + b, 0), pages: counts.length };
};

export const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

export const average = (search, size, perPage, targets) => {
  const found = targets.map((t) => search(size, perPage, t));
  return { compares: mean(found.map((f) => f.compares)), pages: mean(found.map((f) => f.pages)) };
};

// 서로 다른 잎 N개에 무작위로 m건을 넣을 때 건드리는 잎 수의 기댓값
export const touchedLeaves = (leaves, inserts) => leaves * (1 - (1 - 1 / leaves) ** inserts);

export const mulberry32 = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
