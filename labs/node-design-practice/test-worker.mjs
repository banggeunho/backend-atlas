import { parentPort } from 'node:worker_threads';

const ACTIONS = {
  crash: () => {
    throw new Error('일부러 죽음');
  },
  exit: (code) => process.exit(code),
  forever: () => {
    while (true);
  },
  double: (n) => ({ value: n * 2 }),
};
parentPort.on('message', (message) => {
  const [name, value] = Object.entries(message)[0];
  parentPort.postMessage(ACTIONS[name](value));
});
parentPort.postMessage('준비');
