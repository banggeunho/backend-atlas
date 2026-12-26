import { parentPort } from 'node:worker_threads';

const tell = (message) => (parentPort ? parentPort.postMessage(message) : process.send(message));
setInterval(() => {}, 60_000);
tell('ready');
