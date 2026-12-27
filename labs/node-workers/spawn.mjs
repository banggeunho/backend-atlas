import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { percentile } from './stats.mjs';

const FILE = new URL('./echo-worker.mjs', import.meta.url);
const ROUNDS = 20;
const MIB = 1024 * 1024;

const timed = async (work) => {
  const startedAt = performance.now();
  await work();
  return performance.now() - startedAt;
};
const repeat = async (work) => {
  const times = [];
  for (let i = 0; i < ROUNDS; i += 1) times.push(await timed(work));
  return percentile(times, 50).toFixed(2);
};
const ask = async (worker) => {
  worker.postMessage('hi');
  await once(worker, 'message');
};
const startAndAsk = async () => {
  const worker = new Worker(FILE);
  await once(worker, 'message');
  await ask(worker);
  await worker.terminate();
};

const kept = new Worker(FILE);
await once(kept, 'message');
await ask(kept);
console.log(`일마다 새 워커\t${await repeat(startAndAsk)}ms`);
console.log(`띄워 둔 워커\t${await repeat(() => ask(kept))}ms`);

const before = process.memoryUsage().rss;
const more = Array.from({ length: 8 }, () => new Worker(FILE));
await Promise.all(more.map((worker) => once(worker, 'message')));
console.log(`워커 하나의 메모리\t${((process.memoryUsage().rss - before) / MIB / 8).toFixed(1)}MiB`);
await Promise.all([kept, ...more].map((worker) => worker.terminate()));
