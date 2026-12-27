import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

const NS_PER_MS = 1e6;

export const startEvidence = () => {
  const delay = monitorEventLoopDelay();
  const loop = performance.eventLoopUtilization();
  delay.enable();
  return () => {
    delay.disable();
    return {
      loopPercent: performance.eventLoopUtilization(loop).utilization * 100,
      delayMeanMs: delay.mean / NS_PER_MS,
      delayP99Ms: delay.percentile(99) / NS_PER_MS,
      delayMaxMs: delay.max / NS_PER_MS,
    };
  };
};
