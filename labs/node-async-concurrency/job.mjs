import { fetchStock } from './api.mjs';
import { METHODS } from './methods.mjs';
import { watchMemory } from './memory.mjs';

// 조건 하나를 새 프로세스에서 실행하고, 끝까지 살아 있으면 결과를 한 줄로 알린다.
const [method, count, size = '100', query = ''] = process.argv.slice(2);
const ids = Array.from({ length: Number(count) }, (_, id) => id);
const times = [];

const timedCall = async (id, { signal } = {}) => {
  const startedAt = performance.now();
  await fetchStock(id, { query, signal });
  times.push(performance.now() - startedAt);
};
const idle = () => new Promise(() => {});

// 서버가 평소에 들고 있는 상품 정보를 흉내 낸다. 힙에 약 100MiB를 차지한다.
const PRODUCTS = Number(process.env.KEPT_PRODUCTS ?? 0);
const kept = Array.from({ length: PRODUCTS }, (_, id) => ({ id, name: `상품 ${id}`, tags: [id, id + 1, id + 2] }));
globalThis.gc?.();

const memory = watchMemory();
if (method === 'promises') {
  const waiting = ids.map(idle);
  Promise.all(waiting);
  console.log(JSON.stringify({ ms: 0, times: [], ...memory.stop() }));
} else {
  const startedAt = performance.now();
  await METHODS[method](ids, Number(size), timedCall);
  console.log(JSON.stringify({ ms: performance.now() - startedAt, times, ...memory.stop() }));
}
if (kept.length !== PRODUCTS) throw new Error('상품 정보가 사라짐');
