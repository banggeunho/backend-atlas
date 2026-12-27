import { parentPort } from 'node:worker_threads';

// 받은 때만 알린다. 받은 값을 돌려보내지 않는다.
parentPort.on('message', () => {
  parentPort.postMessage('got');
  setImmediate(() => globalThis.gc?.());
});
parentPort.postMessage('ready');
