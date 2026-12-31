export const mulberry32 = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const shuffle = (list, random) => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

// 판매량이 모두 다른 상품
export const ascending = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, sold: i + 1 }));
export const inputs = (n, seed) => {
  const up = ascending(n);
  return { mixed: shuffle(up, mulberry32(seed)), up, down: [...up].reverse() };
};
