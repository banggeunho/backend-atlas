// 워커 12개를 75초 동안 쉬지 않게 하고, 끝난 순간의 1분 load average를 읽는다.
import { readFile } from 'node:fs/promises';
import { createGet, pause, waitReady } from './request.mjs';

const SECONDS = 75;
const CALM = 0.5;
const CASES = [
  { host: 'busy-quota', name: '한도 2개' },
  { host: 'busy-pinned', name: 'CPU 2개에 고정' },
];

const oneMinute = async () => Number((await readFile('/proc/loadavg', 'utf8')).split(' ')[0]);

// 앞 실험의 부하가 1분 값에서 빠질 때까지 기다린다.
const waitCalm = async (left = 120) => {
  if ((await oneMinute()) < CALM) return;
  if (left === 0) throw new Error('서버가 조용해지지 않음');
  await pause(5_000);
  await waitCalm(left - 1);
};

const measure = async ({ host, name }) => {
  const get = createGet(host);
  await waitReady(get);
  await waitCalm();
  const before = await oneMinute();
  const until = performance.now() + SECONDS * 1_000;
  while (performance.now() < until) await get('/recalculate');
  return [name, before, await oneMinute()];
};

console.log(['조건', '시작 전', '75초 뒤'].join('\t'));
for (const item of CASES) console.log((await measure(item)).join('\t'));
