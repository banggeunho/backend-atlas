import { readFile } from 'node:fs/promises';

const parseFlat = (text) => Object.fromEntries(text.trim().split('\n').map((line) => line.split(' ')).map(([key, value]) => [key, Number(value)]));

// 읽지 못한 값을 0으로 바꾸면 막히지 않은 것처럼 보인다.
export const toEvidence = (cpuStat) => {
  const { usage_usec, nr_periods, nr_throttled } = parseFlat(cpuStat);
  if ([usage_usec, nr_periods, nr_throttled].some((value) => !Number.isFinite(value))) throw new Error('cpu.stat에 필요한 항목이 없음');
  return { cpuMs: usage_usec / 1_000, periods: nr_periods, throttled: nr_throttled };
};

export const readEvidence = async () => toEvidence(await readFile('/sys/fs/cgroup/cpu.stat', 'utf8'));

export const difference = (before, after) => Object.fromEntries(Object.keys(before).map((key) => [key, after[key] - before[key]]));
