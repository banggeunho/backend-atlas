import { PerformanceObserver, constants } from 'node:perf_hooks';

const NAMES = {
  [constants.NODE_PERFORMANCE_GC_MINOR]: 'scavenge',
  [constants.NODE_PERFORMANCE_GC_MAJOR]: 'markCompact',
};
const empty = () => ({ count: 0, totalMs: 0, maxMs: 0 });

export const createGcStats = () => {
  const stats = {};
  const reset = () => Object.assign(stats, { scavenge: empty(), markCompact: empty(), other: empty() });
  reset();
  const add = ({ kind, duration }) => {
    const one = stats[NAMES[kind] ?? 'other'];
    one.count += 1;
    one.totalMs += duration;
    one.maxMs = Math.max(one.maxMs, duration);
  };
  return { stats, add, reset };
};

export const watchGc = () => {
  const { stats, add, reset } = createGcStats();
  const observer = new PerformanceObserver((list) =>
    list.getEntries().forEach(({ detail, duration }) => add({ kind: detail.kind, duration })));
  observer.observe({ entryTypes: ['gc'] });
  return { stats, reset };
};
