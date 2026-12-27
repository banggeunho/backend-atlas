export const percentile = (values, percent) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(Math.ceil((percent / 100) * sorted.length) - 1, 0)];
};
export const round = (value) => (typeof value === 'number' ? Math.round(value * 10) / 10 : value);

// 씨앗이 같으면 늘 같은 순서로 나오는 난수다. 도착 간격을 회차마다 같게 한다.
export const createRandom = (seed) => {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
};
export const nextGapMs = (ratePerSecond, random) => (-Math.log(1 - random()) * 1_000) / ratePerSecond;
