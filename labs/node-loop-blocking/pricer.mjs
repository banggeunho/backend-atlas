import { once } from 'node:events';
import { Worker } from 'node:worker_threads';

// 워커 하나에 일을 맡기고, 답을 요청 번호로 찾아 돌려준다. 워커가 끝나면 기다리던 요청도, 뒤에 온 요청도 거절한다.
export const startPricer = async (script = new URL('./worker.mjs', import.meta.url)) => {
  const worker = new Worker(script);
  const waiting = new Map();
  let nextId = 0;
  let closedBy;
  await once(worker, 'message');
  worker.on('message', ({ id, body }) => {
    waiting.get(id).resolve(body);
    waiting.delete(id);
  });
  const close = (error) => {
    closedBy ??= error;
    for (const { reject } of waiting.values()) reject(closedBy);
    waiting.clear();
  };
  worker.on('error', close);
  worker.on('exit', () => close(new Error('워커가 끝남')));
  const ask = (message) =>
    new Promise((resolve, reject) => {
      if (closedBy) return reject(closedBy);
      nextId += 1;
      worker.postMessage({ ...message, id: nextId });
      waiting.set(nextId, { resolve, reject });
    });
  return { ask, stop: () => worker.terminate() };
};
