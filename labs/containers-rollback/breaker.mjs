const LIMITS = { min: 3, max: 200 };
const clamp = (value) => Math.min(LIMITS.max, Math.max(LIMITS.min, value));

// 문서의 BOUNDED_PERCENT 계산: 올림한 뒤 3과 200 사이로 맞춘다.
export const failureThreshold = (desired, percent = 50) => clamp(Math.ceil((desired * percent) / 100));

const nextCount = (count, result, reset) => {
  if (result === 'fail') return count + 1;
  return reset ? 0 : count;
};

// results: 'fail'은 뜨지 못했거나 헬스 체크에 실패한 태스크, 'ok'는 통과한 태스크.
export const countFailures = (results, { threshold, reset = true }) => {
  const counts = results.reduce((all, result) => [...all, nextCount(all.at(-1) ?? 0, result, reset)], []);
  return { counts, failedAt: counts.findIndex((count) => count >= threshold) };
};
