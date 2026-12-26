import { difference } from './evidence.mjs';

const REPEAT = 5;
const CASES = [
  { name: '짧은 계산', host: 'roomy', path: '/calculate/short' },
  { name: '긴 계산', host: 'roomy', path: '/calculate/long' },
  { name: '짧은 계산(0.2)', host: 'low-cpu', path: '/calculate/short' },
  { name: '파일', host: 'roomy', path: '/catalog' },
  { name: '파일(96MiB)', host: 'low-memory', path: '/catalog' },
  { name: '주문 저장', host: 'roomy', path: '/save' },
  { name: '결제 API', host: 'roomy', path: '/pay' },
];

const MIB = 1024 * 1024;
const row = (cells) => console.log(cells.join('\t'));
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const get = async (host, path) => {
  const response = await fetch(`http://${host}:3000${path}`, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${host}${path}가 ${response.status}로 답함`);
  return response.json();
};

const waitReady = async (host, left = 60) => {
  try {
    await get(host, '/evidence');
  } catch (error) {
    if (left === 0) throw error;
    await pause(500);
    await waitReady(host, left - 1);
  }
};

const measureOnce = async ({ host, path }) => {
  const before = await get(host, '/evidence');
  const startedAt = performance.now();
  await get(host, path);
  const responseMs = performance.now() - startedAt;
  return { responseMs, ...difference(before, await get(host, '/evidence')) };
};

const measure = async (item) => {
  // 첫 실행에만 드는 준비 비용(코드 컴파일, 첫 파일 읽기)을 결과에서 뺀다.
  await get(item.host, item.path);
  const runs = [];
  for (let i = 0; i < REPEAT; i += 1) runs.push(await measureOnce(item));
  return Object.fromEntries(Object.keys(runs[0]).map((key) => [key, median(runs.map((run) => run[key]))]));
};

await Promise.all([...new Set(CASES.map((item) => item.host))].map((host) => waitReady(host)));
row(['요청', '응답', 'CPU', '막힘', '다시 읽음', '쓰기']);
for (const item of CASES) {
  const r = await measure(item);
  row([item.name, `${Math.round(r.responseMs)}ms`, `${Math.round(r.cpuMs)}ms`, `${Math.round(r.throttledMs)}ms`, `${Math.round(r.refaultBytes / MIB)}MiB`, `${r.writeCount}번`]);
}
console.log(`\n요청마다 ${REPEAT}번, 중앙값`);
