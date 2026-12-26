import { once } from 'node:events';
import { readFileSync, readdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createTransfer, createWarehouses } from './transfer.mjs';

const WATCH_MS = 3000;
const MOVES = 100;

// 목록을 읽은 뒤 끝난 스레드는 파일이 없으므로 건너뛴다.
const readTask = (tid, file) => {
  try {
    return readFileSync(`/proc/self/task/${tid}/${file}`, 'utf8').trim();
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes(error.code)) return '';
    throw error;
  }
};
const workerPlaces = () =>
  readdirSync('/proc/self/task')
    .filter((tid) => readTask(tid, 'comm').startsWith('WorkerThread'))
    .map((tid) => readTask(tid, 'wchan'));

const watchStuck = async () => {
  const before = process.cpuUsage();
  await sleep(1000);
  const { user, system } = process.cpuUsage(before);
  return { cpuMs: (user + system) / 1000, places: workerPlaces() };
};

// 두 워커가 서로 반대 방향으로 재고를 옮긴다.
export const race = async (method, { holdMs = 1, watchMs = WATCH_MS } = {}) => {
  const warehouses = createWarehouses();
  const workers = [[0, 1], [1, 0]].map(([from, to]) =>
    new Worker(new URL(import.meta.url), { workerData: { method, from, to, warehouses, holdMs } }));
  const all = Promise.all(workers.map((w) => once(w, 'message')));
  const finished = await Promise.race([all.then(() => true), sleep(watchMs, false)]);
  const stuck = finished ? null : await watchStuck();
  await Promise.all(workers.map((w) => w.terminate()));
  return { finished, total: warehouses.stock[0] + warehouses.stock[1], stuck };
};

const main = async () => {
  console.log(['락을 잡는 방법', '결과', '재고 합'].join('\t'));
  for (const [name, method] of [['보내는 창고부터', 'inGivenOrder'], ['번호가 작은 것부터', 'inNumberOrder'], ['시간제한과 재시도', 'withTimeout']]) {
    const r = await race(method);
    console.log([name, r.finished ? `${MOVES * 2}건 끝남` : `${WATCH_MS / 1000}초 뒤에도 멈춤`, r.total].join('\t'));
    if (r.stuck) console.log(`멈춘 동안 1초의 CPU 시간 ${r.stuck.cpuMs.toFixed(1)}ms, 두 워커가 잠든 곳 ${r.stuck.places.join(' ')}`);
  }
};

const startedDirectly = isMainThread && process.argv[1]?.endsWith('deadlock.mjs');
if (startedDirectly) await main();
if (!isMainThread) {
  const { method, from, to, warehouses, holdMs } = workerData;
  const transfer = createTransfer(warehouses, { holdMs });
  for (let i = 0; i < MOVES; i += 1) transfer[method](from, to);
  parentPort.postMessage('done');
}
