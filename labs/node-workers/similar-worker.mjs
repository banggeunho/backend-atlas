import { parentPort, workerData } from 'node:worker_threads';
import { buildTable, findSimilar } from './table.mjs';

// shared가 있으면 표를 함께 쓰고, 없으면 워커마다 한 벌씩 만든다.
const table = workerData.shared ? new Float32Array(workerData.shared) : buildTable();

const compute = (id) => {
  try {
    return { value: findSimilar(table, id) };
  } catch (error) {
    return { error: error.message };
  }
};
parentPort.on('message', (id) => parentPort.postMessage(compute(id)));
