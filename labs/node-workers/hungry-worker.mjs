import { parentPort } from 'node:worker_threads';

const kept = [];
const fill = () => {
  while (true) kept.push({ at: kept.length, text: `상품 ${kept.length}` });
};
const work = (name) => (name === 'fill' ? fill() : { value: name });
parentPort.on('message', (name) => parentPort.postMessage(work(name)));
