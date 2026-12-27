import { once } from 'node:events';
import { stat } from 'node:fs/promises';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { hashPassword } from './hash.mjs';

const HASHES = 8;
const hashAll = () => Promise.all(Array.from({ length: HASHES }, hashPassword));

const checkPool = async (name) => {
  const startedAt = performance.now();
  await stat('.');
  console.log(`${name}\t${(performance.now() - startedAt).toFixed(1)}ms`);
};

// 워커 스레드가 맡긴 해시도 메인 스레드의 파일 작업을 기다리게 하는지 본다.
const main = async () => {
  const worker = new Worker(new URL(import.meta.url));
  await once(worker, 'message');
  await checkPool('풀이 비었을 때');
  worker.postMessage('start');
  await once(worker, 'message');
  await checkPool('워커가 해시 8개를 맡긴 뒤');
  await worker.terminate();
};

const work = () => {
  parentPort.once('message', () => {
    hashAll();
    parentPort.postMessage('started');
  });
  parentPort.postMessage('ready');
};

await (isMainThread ? main() : work());
