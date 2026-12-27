import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { buildTable, DIMENSIONS } from './table.mjs';
import { percentile } from './stats.mjs';

const ROUNDS = 7;
const PRODUCTS = 32_768;

// 같은 숫자 16MiB를 네 가지로 넘긴다. 보내는 스레드가 막힌 시간과 받는 쪽에 도착할 때까지의 시간을 잰다.
const asObjects = (table) =>
  Array.from({ length: PRODUCTS }, (_, id) => ({ id, scores: Array.from(table.subarray(id * DIMENSIONS, (id + 1) * DIMENSIONS)) }));

const WAYS = {
  '객체 배열': (table) => ({ value: asObjects(table), move: [] }),
  'ArrayBuffer 복사': (table) => ({ value: table.slice(), move: [] }),
  'ArrayBuffer transfer': (table) => {
    const value = table.slice();
    return { value, move: [value.buffer] };
  },
  SharedArrayBuffer: () => ({ value: buildTable(PRODUCTS, SharedArrayBuffer), move: [] }),
  '상품 번호 하나': () => ({ value: 7, move: [] }),
};

const send = async (worker, { value, move }) => {
  const arrived = once(worker, 'message');
  const startedAt = performance.now();
  worker.postMessage(value, move);
  const blocked = performance.now() - startedAt;
  await arrived;
  return { blocked, arrived: performance.now() - startedAt };
};

const table = buildTable(PRODUCTS);
console.log(['넘기는 방법', '보내는 쪽이 막힌 ms', '도착까지 ms', '넘긴 뒤 보낸 쪽의 크기'].join('\t'));
for (const [name, make] of Object.entries(WAYS)) {
  const worker = new Worker(new URL('./echo-worker.mjs', import.meta.url));
  await once(worker, 'message');
  const results = [];
  let left;
  for (let i = 0; i < ROUNDS; i += 1) {
    // 앞 회차의 객체가 쌓여 컨테이너 메모리를 넘지 않게 치운다
    globalThis.gc();
    const message = make(table);
    results.push(await send(worker, message));
    left = message.value.byteLength ?? '-';
  }
  const middle = (key) => percentile(results.map((result) => result[key]), 50).toFixed(2);
  console.log([name, middle('blocked'), middle('arrived'), left].join('\t'));
  await worker.terminate();
}
