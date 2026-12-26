import { parentPort } from 'node:worker_threads';
import { calculate } from './work.mjs';

parentPort.on('message', (cpuMs) => {
  calculate(cpuMs);
  parentPort.postMessage('done');
});
