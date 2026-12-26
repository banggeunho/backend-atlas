import { difference } from './evidence.mjs';
import { RECALCULATE_EVERY_MS, sendEvery } from './load.mjs';
import { createGet, waitReady } from './request.mjs';
import { percentile } from './stats.mjs';

const WARM_UP_SECONDS = 1;
const SECONDS = 8;
const STOCK_EVERY_MS = 10;
const CASES = [
  { host: 'workers-12', name: '12개' },
  { host: 'workers-4', name: '4개' },
  { host: 'workers-4-shared', name: '4개, 겹침' },
  { host: 'workers-2', name: '2개' },
  { host: 'cpus-4', name: '12개, 한도 4' },
  { host: 'cpus-4-workers-4', name: '4개, 한도 4' },
];

const load = (get, seconds) =>
  Promise.all([sendEvery(get, '/stock', STOCK_EVERY_MS, seconds), sendEvery(get, '/recalculate', RECALCULATE_EVERY_MS, seconds)]);

const measure = async ({ host, name }) => {
  const get = createGet(host);
  await load(get, WARM_UP_SECONDS);
  const before = await get('/evidence');
  const startedAt = performance.now();
  const [stock, recalculate] = await load(get, SECONDS);
  const elapsedMs = performance.now() - startedAt;
  const { cpuMs, throttled, periods } = difference(before, await get('/evidence'));
  return [name, `${(cpuMs / elapsedMs).toFixed(2)}개`, `${throttled}/${periods}`, ...[percentile(stock, 0.99), percentile(recalculate, 0.5)].map((ms) => `${Math.round(ms)}ms`)];
};

for (const { host } of CASES) await waitReady(createGet(host));
console.log(['워커', '쓴 CPU', '막힌 주기', '조회 p99', '재계산'].join('\t'));
for (const item of CASES) console.log((await measure(item)).join('\t'));
