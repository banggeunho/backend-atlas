import { percentile, round } from './stats.mjs';

// 구간마다 걸린 시간을 모은다. 실패한 구간도 빠뜨리지 않고 성공 여부를 따로 센다.
export const createStages = (now = () => performance.now()) => {
  let entries = [];
  const timed = async (name, work) => {
    const from = now();
    let ok = false;
    try {
      const result = await work();
      ok = true;
      return result;
    } finally {
      entries.push({ name, ms: now() - from, ok });
    }
  };
  const summary = (name) => {
    const own = entries.filter((entry) => entry.name === name);
    return { p95: round(percentile(own.map((entry) => entry.ms), 95)), failed: own.filter((entry) => !entry.ok).length };
  };
  // 지금까지 모은 것을 돌려주고 새로 모은다.
  const take = () => {
    const result = Object.fromEntries([...new Set(entries.map((entry) => entry.name))].map((name) => [name, summary(name)]));
    entries = [];
    return result;
  };
  return { timed, take };
};
