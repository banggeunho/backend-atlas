// 스레드마다 자기 칸만 고친다. 칸 사이의 거리만 4, 64, 128바이트로 바꾼다.
import { once } from 'node:events';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { makeLines, parse } from './events.mjs';

const CELL_BYTES = 4;
const LAST_CELL_BYTES = 128;
const JOBS = {
  '더하기만': { rounds: 100_000_000, make: () => () => 1 },
  '해석하고 더하기': { rounds: 10_000_000, make: () => { const lines = makeLines(); return (i) => (parse(lines[i % lines.length]) >= 0 ? 1 : 0); } },
};

const work = ({ cells, index, job }) => {
  const step = JOBS[job].make();
  const { rounds } = JOBS[job];
  for (let i = 0; i < rounds; i += 1) cells[index] += step(i);
};

const elapsedPerRound = async ({ threads, distance, job }) => {
  const cells = new Int32Array(new SharedArrayBuffer(threads * distance + LAST_CELL_BYTES));
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const workers = Array.from({ length: threads }, (_, id) =>
    new Worker(new URL(import.meta.url), { workerData: { cells, gate, job, index: (id * distance) / CELL_BYTES } }));
  await Promise.all(workers.map((w) => once(w, 'message')));
  const exits = workers.map((w) => once(w, 'exit'));
  const started = performance.now();
  Atomics.store(gate, 0, 1);
  Atomics.notify(gate, 0);
  await Promise.all(exits);
  const { rounds } = JOBS[job];
  const correct = workers.every((_, id) => cells[(id * distance) / CELL_BYTES] === rounds);
  if (!correct) throw new Error('자기 칸의 합이 맞지 않음');
  return ((performance.now() - started) * 1e6) / rounds;
};

const main = async () => {
  console.log(['하는 일', '스레드', '칸 거리', '한 번에 걸린 시간'].join('\t'));
  for (const job of Object.keys(JOBS)) {
    for (const [threads, distance] of [[1, 4], [2, 4], [8, 4], [8, 64], [8, 128]]) {
      const ns = await elapsedPerRound({ threads, distance, job });
      console.log([job, `${threads}개`, `${distance}바이트`, `${ns.toFixed(1)}ns`].join('\t'));
    }
  }
};

if (isMainThread) {
  await main();
} else {
  parentPort.postMessage('ready');
  Atomics.wait(workerData.gate, 0, 0);
  work(workerData);
}
