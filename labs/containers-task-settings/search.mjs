// 상품 검색 서버를 흉내 낸다. 상품 정보는 계속 들고 있고, 검색 결과는 잠깐 두었다가 버린다.
// 환경 변수: CATALOG(살아 있는 객체 MiB), BUFFERS(힙 밖 MiB), SECONDS(실행 시간), PAUSE(검색 사이에 쉬는 ms), RECENT(함께 들고 있는 검색 결과 수, 하나에 0.5MiB)
import { PerformanceObserver } from 'node:perf_hooks';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { getHeapStatistics } from 'node:v8';
import { readMemory } from './cgroup.mjs';

const MiB = 1 << 20;
const number = (name, fallback) => Number(process.env[name] ?? fallback);
const catalogMiB = number('CATALOG', 150);
const buffersMiB = number('BUFFERS', 60);
const seconds = number('SECONDS', 20);
const keep = number('RECENT', 40);
const pause = number('PAUSE', 0);

const ROW_BYTES = 1024;
const makeRows = (mib) => Array.from({ length: (mib * MiB) / ROW_BYTES }, (_, id) => ({
  id, prices: Array.from({ length: 116 }, (__, i) => id + i + 0.5),
}));

const catalog = makeRows(catalogMiB);
const buffers = Array.from({ length: buffersMiB }, () => Buffer.alloc(MiB, 1));

const recent = [];
const search = () => {
  recent.push(makeRows(0.5));
  if (recent.length > keep) recent.shift();
};

let gcMs = 0;
new PerformanceObserver((list) => list.getEntries().forEach((entry) => { gcMs += entry.duration; }))
  .observe({ entryTypes: ['gc'] });

// 수집기가 몫을 다 채운 뒤에 검색을 시작해야 회차마다 조건이 같다.
console.log('ready');
while (!existsSync('/tmp/start')) await sleep(50);
const started = performance.now();
const elapsed = () => performance.now() - started;
let count = 0;
let peak = 0;
let outside = 0;
const report = (state) => console.log(JSON.stringify({
  state, count, seconds: +(elapsed() / 1000).toFixed(1), heapPeakMiB: Math.round(peak / MiB),
  gcPercent: +((gcMs / elapsed()) * 100).toFixed(1),
  outsideMiB: Math.round(outside / MiB), heapLimitMiB: Math.round(getHeapStatistics().heap_size_limit / MiB), ...readMemory(),
}));

let shown = 0;
while (elapsed() < seconds * 1000) {
  search();
  count += 1;
  const { heapUsed, heapTotal, rss } = process.memoryUsage();
  peak = Math.max(peak, heapUsed);
  outside = Math.max(outside, rss - heapTotal);
  if (elapsed() - shown > 50) { shown = elapsed(); report('running'); }
  await sleep(pause);
}
report('done');
if (!catalog.length || !buffers.length) throw new Error('들고 있을 것이 없음');
