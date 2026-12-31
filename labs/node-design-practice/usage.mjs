import { readFile } from 'node:fs/promises';

const MIB = 1024 * 1024;
const readMiB = async (path) => Number(await readFile(path, 'utf8')) / MIB;
const readStat = async (path) => {
  const text = await readFile(path, 'utf8');
  return Object.fromEntries(text.trim().split('\n').map((line) => line.split(' ')).map(([key, value]) => [key, Number(value)]));
};

// 부르는 쪽이 실제로 잰 구간으로 나눌 수 있게 읽은 시각도 알린다.
export const readUsage = async () => {
  const [memory, cpu, totalMiB] = await Promise.all([
    readStat('/sys/fs/cgroup/memory.stat'),
    readStat('/sys/fs/cgroup/cpu.stat'),
    readMiB('/sys/fs/cgroup/memory.current'),
  ]);
  return {
    atUs: Number(process.hrtime.bigint() / 1_000n),
    totalMiB,
    anonMiB: memory.anon / MIB,
    cpuUs: cpu.usage_usec,
    throttled: cpu.nr_throttled,
    periods: cpu.nr_periods,
  };
};
