import { stat } from 'node:fs/promises';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { percentile } from './stats.mjs';

const NS_PER_MS = 1e6;
const US_PER_MS = 1e3;
const POOL_CHECK_MS = 50;

// 할 일이 거의 없는 파일 작업이 끝나는 데 걸린 시간이다. 풀이 비어 있으면 1ms 안팎이다.
export const checkPool = async () => {
  const startedAt = performance.now();
  await stat('.');
  return performance.now() - startedAt;
};

export const startEvidence = () => {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  const waits = [];
  const startedAt = performance.now();
  const cpu = process.cpuUsage();
  const loop = performance.eventLoopUtilization();
  const timer = setInterval(async () => waits.push(await checkPool()), POOL_CHECK_MS);
  delay.enable();
  return () => {
    clearInterval(timer);
    delay.disable();
    const used = process.cpuUsage(cpu);
    return {
      cpuPercent: ((used.user + used.system) / US_PER_MS / (performance.now() - startedAt)) * 100,
      loopPercent: performance.eventLoopUtilization(loop).utilization * 100,
      loopDelayMs: delay.max / NS_PER_MS,
      poolMs: percentile(waits, 95),
    };
  };
};
