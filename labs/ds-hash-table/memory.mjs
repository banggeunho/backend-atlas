// Map의 표가 커지는 앞뒤로 힙을 잰다. 시나리오마다 프로세스를 새로 띄운다.
import { spawnSync } from 'node:child_process';

const MIB = 1024 * 1024;
const FULL = 4_194_304;
const PRICE = 19_900;
const settle = () => { for (let i = 0; i < 4; i += 1) globalThis.gc(); };
const used = () => { const m = process.memoryUsage(); return (m.heapUsed + m.arrayBuffers) / MIB; };
const settled = () => { settle(); return used(); };
const print = (label, value) => console.log(`${label}\t${value.toFixed(1)}`);
const fill = (map, from, to) => { for (let id = from; id <= to; id += 1) map.set(id, PRICE); };

const grow = () => {
  const base = settled();
  const map = new Map();
  fill(map, 1, FULL);
  print('4,194,304개', settled() - base);
  map.set(FULL + 1, PRICE);
  print('하나 더 넣은 직후', used() - base);
  print('GC 뒤', settled() - base);
  map.delete(FULL + 1);
  print('그 하나를 지움', settled() - base);
  for (let id = FULL; map.size > FULL / 2; id -= 1) map.delete(id);
  print(`${map.size}개까지 지움`, settled() - base);
  map.delete(1);
  print(`${map.size}개까지 지움`, settled() - base);
  map.clear();
  print('clear', settled() - base);
  return map;
};

const churn = () => {
  const LIVE = 3_000_000;
  const base = settled();
  const map = new Map();
  fill(map, 1, LIVE);
  print('300만 개', settled() - base);
  let id = LIVE;
  const replace = (times) => {
    for (let i = 0; i < times; i += 1) { map.delete(id - LIVE + 1); map.set((id += 1), PRICE); }
  };
  replace(FULL - LIVE);
  print(`${id - LIVE}번 바꿈, ${map.size}개`, settled() - base);
  replace(1);
  print(`${id - LIVE}번 바꿈, ${map.size}개`, settled() - base);
  replace(12_000_000);
  print(`${id - LIVE}번 바꿈, ${map.size}개`, settled() - base);
  return map;
};

const COUNT = 5_000_000;
const one = () => {
  const base = settled();
  const map = new Map();
  fill(map, 1, COUNT);
  print('Map 하나', settled() - base);
  return map;
};
const split = () => {
  const base = settled();
  const maps = Array.from({ length: 64 }, () => new Map());
  for (let id = 1; id <= COUNT; id += 1) maps[id % 64].set(id, PRICE);
  print('Map 64개', settled() - base);
  return maps;
};
// 8,388,608개에서는 64개 표가 모두 가득 찬다. 하나를 더 넣으면 표 하나만, 64개를 더 넣으면 모두 커진다.
const splitGrow = () => {
  const base = settled();
  const maps = Array.from({ length: 64 }, () => new Map());
  const add = (from, to) => { for (let id = from; id <= to; id += 1) maps[id % 64].set(id, PRICE); };
  add(1, FULL * 2);
  print('나눈 표, 8,388,608개', settled() - base);
  add(FULL * 2 + 1, FULL * 2 + 1);
  print('나눈 표, 하나 더', settled() - base);
  add(FULL * 2 + 2, FULL * 2 + 64);
  print('나눈 표, 64개 더', settled() - base);
  return maps;
};
const typed = () => {
  const base = settled();
  const prices = new Int32Array(8_388_608).fill(-1);
  for (let id = 1; id <= COUNT; id += 1) prices[id] = PRICE;
  print('Int32Array', settled() - base);
  return prices;
};
const strings = () => {
  const base = settled();
  const map = new Map();
  for (let id = 1; id <= 1_000_000; id += 1) map.set(`opt-${id}`, PRICE);
  print('문자열 키 100만 개', settled() - base);
  return map;
};

// 힙 한도 300MiB: 커진 뒤의 224MiB는 들어가지만, 옮기는 동안의 336MiB는 들어가지 않는다.
const tight = () => {
  const map = new Map();
  fill(map, 1, FULL);
  settle();
  print('4,194,304개', process.memoryUsage().heapUsed / MIB);
  map.set(FULL + 1, PRICE);
  print('하나 더', process.memoryUsage().heapUsed / MIB);
  return map;
};

const SCENARIOS = { grow, churn, one, split, splitGrow, typed, strings, tight };
const HEAP_LIMIT = { tight: 300 };
const runAll = () => {
  for (const name of Object.keys(SCENARIOS)) {
    console.log(`# ${name}`);
    const flags = ['--expose-gc', `--max-old-space-size=${HEAP_LIMIT[name] ?? 460}`, import.meta.filename, name];
    const { stdout, stderr, status, signal } = spawnSync(process.execPath, flags, { timeout: 40_000, encoding: 'utf8' });
    process.stdout.write(stdout);
    const fatal = stderr.split('\n').find((line) => line.startsWith('FATAL'));
    if (status !== 0) console.log(`끝난 까닭\t${fatal ?? stderr}\t${status ?? signal}`);
  }
};

const name = process.argv[2];
if (name) globalThis.kept = SCENARIOS[name]();
else runAll();
