import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { checkPool } from './evidence.mjs';

// 본문의 지표 코드다. 간격, 기록하는 곳, 풀 확인을 바꿔 넣을 수 있다.
export const startMetrics = ({ intervalMs, record, check = checkPool }) => {
  const delay = monitorEventLoopDelay();
  let last = performance.eventLoopUtilization();
  delay.enable();
  const timer = setInterval(async () => {
    const now = performance.eventLoopUtilization();
    const loop = performance.eventLoopUtilization(now, last);
    last = now;
    const delayMs = delay.max / 1e6;
    // 풀 확인을 기다린 뒤에 지우면 그 사이에 막힌 시간이 기록되지 않는다.
    delay.reset();
    record({ loopUse: loop.utilization, delayMs, poolMs: await check(), ...process.memoryUsage() });
  }, intervalMs);
  return () => {
    clearInterval(timer);
    delay.disable();
  };
};
