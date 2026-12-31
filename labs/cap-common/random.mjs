// 늘 같은 순서를 내는 난수. 모형을 되풀이해도 결과가 같다.
export const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
export const exponential = (random, mean) => -Math.log(1 - random()) * mean;
export const arrivals = (random, perSecond, seconds) => {
  const times = [];
  for (let at = exponential(random, 1 / perSecond); at < seconds; at += exponential(random, 1 / perSecond)) times.push(at);
  return times;
};
export const mean = (values) => values.reduce((sum, one) => sum + one, 0) / values.length;
export const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p / 100) - 1)];
export const pickOne = (random, count) => Math.floor(random() * count);
