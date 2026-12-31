import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream, readFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { memoryNow } from './evidence.mjs';
import { makeItems } from './causes.mjs';

// 메모리가 100MiB쯤 느는 다섯 가지를 저마다 새 프로세스로 만들고, 늘었을 때와 일이 끝난 뒤를 비교한다.
const ROUNDS = 40;
const ITEMS_PER_ROUND = 40_000;
const BYTES_PER_ROUND = 2.5 * 1024 * 1024;
const kept = [];
const hold = async (value, ms) => { await pause(ms); return value.length; };
const block = Buffer.alloc(BYTES_PER_ROUND, 1);
const writeFileRound = (stream) => new Promise((resolve) => { stream.write(block, resolve); });

const CASES = {
  '객체를 남김': () => { kept.push(makeItems(ITEMS_PER_ROUND)); },
  'Buffer를 남김': () => { kept.push(Buffer.alloc(BYTES_PER_ROUND, 1)); },
  '진행 중인 요청': () => { hold(makeItems(ITEMS_PER_ROUND), 6_000); },
  '버린 객체': () => { makeItems(ITEMS_PER_ROUND); },
  '파일 쓰기': (stream) => writeFileRound(stream),
};
const statOf = (text, name) => Number(new RegExp(`^${name} (\\d+)`, 'm').exec(text)[1]);
// file에는 공유 메모리(shmem)도 들어 있어 뺀다.
const fileCache = () => {
  const text = readFileSync('/sys/fs/cgroup/memory.stat', 'utf8');
  return Math.round((statOf(text, 'file') - statOf(text, 'shmem')) / 1024 / 1024);
};
const now = () => ({ ...memoryNow(), file: fileCache() });

const runCase = async (name) => {
  global.gc();
  await pause(300);
  const stream = createWriteStream('/tmp/out.bin');
  const before = now();
  for (let i = 0; i < ROUNDS; i += 1) {
    await CASES[name](stream);
    await pause(50);
  }
  const grown = now();
  await pause(7_000);
  global.gc();
  await pause(300);
  const after = now();
  const diff = (a) => Object.fromEntries(Object.keys(a).map((key) => [key, a[key] - before[key]]));
  console.log(JSON.stringify({ name, before, grown: diff(grown), after: diff(after) }));
};

const runAll = async () => {
  for (const name of Object.keys(CASES)) {
    const child = fork(new URL(import.meta.url), [name], { execArgv: ['--expose-gc'] });
    const [code] = await once(child, 'exit');
    if (code !== 0) throw new Error(`${name}: 종료 코드 ${code}`);
  }
};
await (process.argv[2] ? runCase(process.argv[2]) : runAll());
