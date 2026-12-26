import { setTimeout as sleep } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { createShared, sum } from './strategies.mjs';

const GIVE_UP_MS = 20000;
const [START, STOP] = [0, 1];

const receive = (worker, pick) => new Promise((resolve, reject) => {
  worker.on('message', (m) => { if (pick(m)) resolve(m); });
  worker.once('error', reject);
  worker.once('exit', () => reject(new Error('워커가 결과 없이 끝남')));
});

const withDeadline = (promise) => Promise.race([
  promise,
  sleep(GIVE_UP_MS, null, { ref: false }).then(() => { throw new Error(`${GIVE_UP_MS}ms 안에 끝나지 않음`); }),
]);

const addBatches = (worker, counts) =>
  worker.on('message', ({ batch }) => batch?.forEach((product) => { counts[product] += 1; }));

// ms 동안 처리하게 한 뒤, 워커가 센 건수와 공유 메모리에 남은 건수를 함께 돌려준다.
export const measure = async ({ strategy, threads, ms }) => {
  const shared = createShared(threads);
  const control = new Int32Array(new SharedArrayBuffer(8));
  const workers = Array.from({ length: threads }, (_, id) =>
    new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { strategy, id, shared, control } }));
  try {
    workers.forEach((w) => addBatches(w, shared.counts));
    const results = Promise.all(workers.map((w) => receive(w, (m) => m.done !== undefined)));
    results.catch(() => {});
    await withDeadline(Promise.all(workers.map((w) => receive(w, (m) => m.ready))));
    const started = performance.now();
    const cpuBefore = process.cpuUsage();
    Atomics.store(control, START, 1);
    Atomics.notify(control, START);
    await sleep(ms);
    Atomics.store(control, STOP, 1);
    const reports = await withDeadline(results);
    const seconds = (performance.now() - started) / 1000;
    const cpu = process.cpuUsage(cpuBefore);
    const done = sum(reports.map((r) => r.done));
    return {
      done,
      kept: sum(shared.counts) + sum(shared.own),
      perSecond: done / seconds,
      sleepsPerSecond: sum(reports.map((r) => r.slept)) / seconds,
      cpus: (cpu.user + cpu.system) / 1e6 / seconds,
      systemShare: cpu.system / (cpu.user + cpu.system),
      waits: sum(reports.map((r) => r.waits)),
    };
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }
};
