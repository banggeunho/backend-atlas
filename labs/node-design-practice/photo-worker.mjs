import { parentPort } from 'node:worker_threads';
import { createConverter } from './photo.mjs';

const convert = createConverter();
const NORMAL = { width: 4_000, height: 3_000 };
// 처음 몇 장은 느리므로 일을 받기 전에 미리 돌린다
for (let id = 0; id < 4; id += 1) convert({ id, ...NORMAL });

const attempt = (photo) => {
  try {
    return { value: convert(photo) };
  } catch (error) {
    return { error: error.message };
  }
};
parentPort.on('message', (photo) => parentPort.postMessage(attempt(photo)));
parentPort.postMessage('준비');
