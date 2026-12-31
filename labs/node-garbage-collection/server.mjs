import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import { setTimeout as pause } from 'node:timers/promises';
import v8 from 'node:v8';
import { createCatalog, LISTS } from './catalog.mjs';
import { watchGc } from './gc-watch.mjs';

// LIST로 정한 방법으로 상품 목록을 답한다. /stats는 앞서 /reset한 뒤의 값을 돌려준다.
const { LIST = 'copy', PRODUCTS = '300000', LEAK = '', RATE_MS = '100' } = process.env;
const makeList = LISTS[LIST];
if (!makeList) throw new Error(`LIST가 틀림: ${LIST}`);
const MIB = 1024 * 1024;
const ITEMS = 1_000;
const catalog = createCatalog(Number(PRODUCTS));
const kept = [];
const getRate = () => pause(Number(RATE_MS), 0.1);

// 관찰자는 하나만 두고 /reset에서는 합만 비운다.
const { stats: gc, reset: resetGc } = watchGc();
let startedAt = performance.now();
let cpu = process.cpuUsage();
let peak = {};
const readMemory = () => {
  const { heapUsed, heapTotal, rss, external } = process.memoryUsage();
  // outside는 힙으로 잡아 둔 것을 뺀 나머지다.
  return { heap: heapUsed / MIB, heapTotal: heapTotal / MIB, rss: rss / MIB, external: external / MIB, outside: (rss - heapTotal) / MIB };
};
setInterval(() => {
  const now = readMemory();
  peak = Object.fromEntries(Object.entries(now).map(([key, value]) => [key, Math.max(peak[key] ?? 0, value)]));
}, 50);

const reset = () => {
  resetGc();
  startedAt = performance.now();
  cpu = process.cpuUsage();
  peak = readMemory();
};
const round = (value) => (typeof value === 'number' ? Math.round(value * 10) / 10 : value);
const stats = () => {
  const ms = performance.now() - startedAt;
  const used = process.cpuUsage(cpu);
  return {
    seconds: round(ms / 1000),
    cpu: Math.round((used.user + used.system) / 10 / ms) / 100,
    gcPercent: round(((gc.scavenge.totalMs + gc.markCompact.totalMs + gc.other.totalMs) / ms) * 100),
    ...gc,
    now: readMemory(),
    peak,
    limit: round(v8.getHeapStatistics().heap_size_limit / MIB),
  };
};

const answerList = async (url, response) => {
  const seed = Number(url.searchParams.get('seed'));
  const body = await makeList(catalog, { seed, count: ITEMS, getRate });
  // 누수를 흉내 낸다. 요청마다 상품 번호가 붙은 작은 기록을 남긴다.
  if (LEAK) kept.push(Array.from({ length: Number(LEAK) }, (_, i) => ({ seed, i })));
  response.setHeader('content-type', 'application/json');
  response.end(body);
};
createServer((request, response) => {
  const url = new URL(request.url, 'http://server');
  if (url.pathname === '/health') return response.end('ok');
  if (url.pathname === '/reset') return response.end(String(reset() ?? 'ok'));
  if (url.pathname === '/stats') return response.end(JSON.stringify(stats()));
  return answerList(url, response);
}).listen(8080);
