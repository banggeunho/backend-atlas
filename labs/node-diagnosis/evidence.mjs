import { readdirSync, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { monitorEventLoopDelay, performance, PerformanceObserver } from 'node:perf_hooks';
import { percentile } from './stats.mjs';

const TICK_MS = 10;
const MIB = 1024 * 1024;
const read = (path) => {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
};

// 스레드마다 지금까지 쓴 CPU 시간이다. 이름에 공백이 있을 수 있어 닫는 괄호 뒤부터 읽는다.
export const parseThread = (text) => {
  const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
  return {
    name: text.slice(text.indexOf('(') + 1, text.lastIndexOf(')')),
    cpuMs: (Number(fields[11]) + Number(fields[12])) * TICK_MS,
  };
};
const readThreads = () => {
  const ids = (() => { try { return readdirSync('/proc/self/task'); } catch { return []; } })();
  return new Map(ids.map((id) => [id, { main: Number(id) === process.pid, ...parseThread(read(`/proc/self/task/${id}/stat`)) }]));
};
const threadUse = (before, after, ms) =>
  [...after].map(([id, t]) => ({
    name: t.main ? 'main' : t.name,
    percent: Math.round(((t.cpuMs - (before.get(id)?.cpuMs ?? 0)) / ms) * 100),
  })).filter((t) => t.percent > 0).sort((a, b) => b.percent - a.percent);
const totalOf = (uses, word) => uses.filter((t) => t.name.includes(word)).reduce((sum, t) => sum + t.percent, 0);

const readCpuStat = () =>
  Object.fromEntries(read('/sys/fs/cgroup/cpu.stat').trim().split('\n').map((line) => line.split(' ')));
export const memoryNow = () => {
  const { rss, heapUsed, external } = process.memoryUsage();
  const inUse = Number(read('/sys/fs/cgroup/memory.current'));
  return Object.fromEntries(Object.entries({ inUse, rss, heapUsed, external }).map(([k, v]) => [k, Math.round(v / MIB)]));
};
const checkPool = async () => {
  const startedAt = performance.now();
  await stat('.');
  return performance.now() - startedAt;
};

// 부른 뒤부터 끝낼 때까지의 지표를 모은다.
export const startEvidence = ({ poolWaiting }) => {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  const gc = { ms: 0, maxMs: 0, major: 0 };
  const checks = [];
  let waitingMax = 0;
  const add = ({ duration, detail }) => {
    gc.ms += duration;
    gc.maxMs = Math.max(gc.maxMs, duration);
    gc.major += detail.kind === 4 ? 1 : 0;
  };
  const observer = new PerformanceObserver((list) => list.getEntries().forEach(add));
  const startedAt = performance.now();
  const cpu = process.cpuUsage();
  const loop = performance.eventLoopUtilization();
  const threads = readThreads();
  const throttled = readCpuStat();
  const timer = setInterval(async () => {
    waitingMax = Math.max(waitingMax, poolWaiting());
    checks.push(await checkPool());
  }, 50);
  observer.observe({ entryTypes: ['gc'] });
  delay.enable();
  return () => {
    const ms = performance.now() - startedAt;
    clearInterval(timer);
    observer.takeRecords().forEach(add);
    observer.disconnect();
    delay.disable();
    const used = process.cpuUsage(cpu);
    const uses = threadUse(threads, readThreads(), ms);
    const cpuStat = readCpuStat();
    return {
      cpu: Math.round((used.user + used.system) / 10 / ms),
      loopUse: Math.round(performance.eventLoopUtilization(loop).utilization * 100),
      loopDelayMs: Math.round(delay.max / 1e6),
      poolCheckP95: Math.round(percentile(checks, 95)),
      waitingMax,
      gcPercent: Math.round((gc.ms / ms) * 100),
      gcMaxMs: Math.round(gc.maxMs),
      gcMajor: gc.major,
      throttled: Number(cpuStat.nr_throttled) - Number(throttled.nr_throttled),
      use: { main: totalOf(uses, 'main'), v8: totalOf(uses, 'V8Worker'), pool: totalOf(uses, 'libuv-worker') },
      threads: uses.slice(0, 6),
      ...memoryNow(),
    };
  };
};
