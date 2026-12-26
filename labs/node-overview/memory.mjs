import { spawnSync } from 'node:child_process';
import { memoryUsage } from 'node:process';

const MIB = 1024 * 1024;
const HEAP_LIMIT_MIB = 100;
const STEP_MIB = 50;
const GOAL_MIB = 200;
const ORDERS_PER_STEP = 500_000;

const FILL = {
  objects: () => Array.from({ length: ORDERS_PER_STEP }, (_, id) => ({ id, price: id * 1.5, name: `상품 ${id}` })),
  // 0으로만 채우면 커널이 실제 메모리를 주지 않아 RSS에 잡히지 않는다.
  buffer: () => Array.from({ length: STEP_MIB }, () => Buffer.alloc(MIB, 1)),
};

const read = () => {
  globalThis.gc();
  const { heapUsed, external, rss } = memoryUsage();
  return { heapUsed, external, rss };
};

const fill = (kind) => {
  const kept = [];
  const before = read();
  kept.push(FILL[kind]());
  const after = read();
  const cells = Object.keys(before).map((key) => `${Math.round((after[key] - before[key]) / MIB)}MiB`);
  console.log([kind, ...cells].join('\t'));
  while (kept.length < GOAL_MIB / STEP_MIB) kept.push(FILL[kind]());
  console.log('survived');
};

const run = (kind) => {
  const flags = ['--expose-gc', `--max-old-space-size=${HEAP_LIMIT_MIB}`];
  const child = spawnSync(process.execPath, [...flags, import.meta.filename, kind], { encoding: 'utf8', timeout: 30_000 });
  const [measured, last] = child.stdout.trim().split('\n');
  const reason = child.stderr.match(/FATAL ERROR: .*/)?.[0] ?? '';
  console.log([measured, last ?? `끝남(${child.signal ?? child.status}) ${reason}`].join('\t'));
};

const [kind] = process.argv.slice(2);
if (kind) fill(kind);
else {
  console.log(['넣은 것', 'heapUsed', 'external', 'RSS', '네 번 넣으면'].join('\t'));
  Object.keys(FILL).forEach(run);
}
