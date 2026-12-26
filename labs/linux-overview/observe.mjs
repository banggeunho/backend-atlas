import { readFile, readdir } from 'node:fs/promises';
import { ranMs, share, stateOf, summarizeStates } from './states.mjs';

const { TARGET, REQUEST_PATH, NAME } = process.env;
const SAMPLES = 100;
const EVERY_MS = 50;
const url = `http://${TARGET}:3000${REQUEST_PATH}`;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const request = async () => {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${url}가 ${response.status}로 답함`);
  await response.text();
};

const findServer = async () => {
  for (const pid of (await readdir('/proc')).filter((name) => /^\d+$/.test(name))) {
    const command = await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '');
    if (command.startsWith('node\0server.mjs')) return pid;
  }
  throw new Error('서버 프로세스를 찾지 못함');
};

const readThreads = async (pid, file) =>
  Promise.all((await readdir(`/proc/${pid}/task`)).map((tid) => readFile(`/proc/${pid}/task/${tid}/${file}`, 'utf8')));

const ranTotal = async (pid) => (await readThreads(pid, 'schedstat')).map(ranMs).reduce((sum, ms) => sum + ms, 0);

const pid = await findServer();
await request();
let done = false;
const load = (async () => {
  while (!done) await request();
})();
const startedAt = performance.now();
const ranBefore = await ranTotal(pid);
const samples = [];
while (samples.length < SAMPLES) {
  samples.push(summarizeStates((await readThreads(pid, 'stat')).map(stateOf)));
  await pause(EVERY_MS);
}
const ran = Math.round((100 * ((await ranTotal(pid)) - ranBefore)) / (performance.now() - startedAt));
done = true;
await load;
console.log([NAME, `${ran}%`, ...['R', 'D', 'S'].map((state) => share(samples, state))].join('\t'));
