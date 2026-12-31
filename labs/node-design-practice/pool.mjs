import { Worker } from 'node:worker_threads';

const RETRY_MS = 1_000;

// 정한 수의 워커에 일을 하나씩 맡긴다. 줄이 가득 차면 거절하고, 워커가 죽으면 맡은 일을 실패로 알리고 새로 띄운다.
export function createPool({ file, size, maxWaiting = Infinity, workerData, resourceLimits }) {
  const idle = [];
  const waiting = [];
  const workers = new Set();
  let closed = false;

  // 복사할 수 없는 값이면 그 일만 실패로 알리고 false를 돌려준다
  const give = (worker, job) => {
    try {
      worker.postMessage(job.input);
      worker.job = job;
      return true;
    } catch (error) {
      job.reject(error);
      return false;
    }
  };
  // 재귀로 부르면 실패할 일이 많이 쌓였을 때 호출 스택이 넘친다
  const next = (worker) => {
    while (waiting.length) if (give(worker, waiting.shift())) return;
    idle.push(worker);
  };
  const ready = (worker) => {
    worker.ready = true;
    next(worker);
  };
  const answer = (worker, { value, error }) => {
    const { job } = worker;
    worker.job = undefined;
    worker.answered = true;
    if (error) job.reject(new Error(error));
    else job.resolve(value);
    next(worker);
  };
  const bury = (worker, code) => {
    workers.delete(worker);
    if (idle.includes(worker)) idle.splice(idle.indexOf(worker), 1);
    worker.job?.reject(worker.failure ?? new Error(`워커가 끝남: ${code}`));
    if (closed) return;
    // 뜨자마자 죽는 워커를 쉬지 않고 다시 띄우지 않는다
    setTimeout(start, worker.answered ? 0 : RETRY_MS).unref();
  };
  const start = () => {
    if (closed) return;
    const worker = new Worker(file, { workerData, resourceLimits });
    workers.add(worker);
    worker.on('message', (message) => (message === '준비' ? ready(worker) : answer(worker, message)));
    worker.on('error', (error) => (worker.failure = error));
    worker.on('exit', (code) => bury(worker, code));
  };
  const run = (input) =>
    new Promise((resolve, reject) => {
      if (closed) return reject(new Error('풀을 닫음'));
      const job = { input, resolve, reject };
      const worker = idle.pop();
      if (worker) return give(worker, job) || next(worker);
      if (waiting.length >= maxWaiting) return reject(new Error('줄이 가득 참'));
      waiting.push(job);
    });
  const close = async () => {
    closed = true;
    for (const job of waiting.splice(0)) job.reject(new Error('풀을 닫음'));
    await Promise.all([...workers].map((worker) => worker.terminate()));
  };

  for (let i = 0; i < size; i += 1) start();
  return { run, close, waiting: () => waiting.length, isReady: () => [...workers].filter(({ ready }) => ready).length === size };
}
