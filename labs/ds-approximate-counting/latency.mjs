import { createNormal, createRandom } from './random.mjs';

export const percentile = (values, p) => {
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.ceil(p * sorted.length) - 1];
};
export const average = (list) => list.reduce((a, b) => a + b) / list.length;

// 몇 번째 요청마다 스무 배 느려지는 서버
const slowDown = (values, everyNth) => (everyNth ? values.map((v, i) => (i % everyNth ? v : v * 20)) : values);

// 응답 시간은 중앙값이 median인 로그 정규 분포에서 뽑는다.
export const world = ({ servers, seed }) => {
  const normal = createNormal(createRandom(seed));
  const draw = ({ requests, median }) => Array.from({ length: requests }, () => median * Math.exp(0.5 * normal()));
  return servers.map((server) => slowDown(draw(server), server.everyNth));
};

const RATIO = 1.1;
export const histogram = (values) => {
  const counts = new Map();
  for (const value of values) {
    const bucket = Math.ceil(Math.log(value) / Math.log(RATIO));
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  return counts;
};
export const addUp = (histograms) => {
  const out = new Map();
  for (const h of histograms) for (const [bucket, count] of h) out.set(bucket, (out.get(bucket) ?? 0) + count);
  return out;
};
// p번째 값이 든 구간의 위쪽 경계
export const fromHistogram = (counts, p) => {
  const total = [...counts.values()].reduce((a, b) => a + b);
  let left = Math.ceil(p * total);
  for (const bucket of [...counts.keys()].sort((a, b) => a - b)) {
    left -= counts.get(bucket);
    if (left <= 0) return RATIO ** bucket;
  }
};
const fast = { requests: 100_000, median: 40 };
export const CASES = {
  same: [fast, fast, fast, { ...fast }],
  busySlow: [fast, fast, fast, { requests: 100_000, median: 400 }],
  idleSlow: [fast, fast, fast, { requests: 1_000, median: 400 }],
  lucky: [fast, fast, fast, { requests: 6_000, median: 400 }],
  // 요청 수는 같고, 한 서버에서만 50건 중 하나가 느리다
  fewSlow: [fast, fast, fast, { ...fast, everyNth: 50 }],
};
export const judge = (servers) => {
  const each = servers.map((values) => percentile(values, 0.99));
  const total = servers.reduce((n, v) => n + v.length, 0);
  return {
    each,
    averaged: average(each),
    weighted: servers.reduce((sum, v, i) => sum + (v.length / total) * each[i], 0),
    actual: percentile(servers.flat(), 0.99),
    merged: fromHistogram(addUp(servers.map(histogram)), 0.99),
  };
};
