import { difference } from './evidence.mjs';
import { createGet, pause, waitReady } from './request.mjs';
import { readRunning } from './running.mjs';
import { average } from './stats.mjs';

const EVERY_MS = 7;
const CASES = [
  { host: 'busy-quota', name: '한도 2개' },
  { host: 'busy-pinned', name: 'CPU 2개에 고정' },
];

const watchRunning = async (isDone) => {
  const samples = [];
  while (!isDone()) {
    samples.push(await readRunning());
    await pause(EVERY_MS);
  }
  return average(samples);
};

const watchFor = (ms) => {
  const until = performance.now() + ms;
  return watchRunning(() => performance.now() > until);
};

const measure = async ({ host, name }) => {
  const get = createGet(host);
  const before = await get('/evidence');
  const startedAt = performance.now();
  let done = false;
  const work = get('/recalculate').finally(() => {
    done = true;
  });
  const running = await watchRunning(() => done);
  await work;
  const elapsedMs = performance.now() - startedAt;
  const { cpuMs, throttled, periods } = difference(before, await get('/evidence'));
  return [name, `${(cpuMs / elapsedMs).toFixed(1)}개`, `${throttled}/${periods}`, `${running.toFixed(1)}개`];
};

for (const { host } of CASES) await waitReady(createGet(host));
console.log(['조건', '쓴 CPU', '막힌 주기', 'R인 스레드'].join('\t'));
console.log(['쉴 때', '-', '-', `${(await watchFor(3_000)).toFixed(1)}개`].join('\t'));
for (const item of CASES) console.log((await measure(item)).join('\t'));
