// 같은 부하에서 한 자리만 막고, 자리마다 기다린 시간과 CPU를 잰다. 컨테이너 안에서 쓴다.
import { execFileSync } from 'node:child_process';
import { closeSync, constants, openSync, promises as fs } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { pg, report, sleep } from '../tx-common/session.mjs';

const [blocked] = process.argv.slice(2);
const [SECONDS, PER_SECOND, CORES] = [8, 50, 2];
const [FILE, STUCK] = ['/dev/shm/price', '/dev/shm/stuck'];
const pool = new pg.Pool({ max: 5 });
const waits = { file: [], coupon: [], pool: [], held: [], query: [], all: [] };
const p99 = (list) => Math.round([...list].sort((a, b) => a - b)[Math.ceil(list.length * 0.99) - 1]);
const timed = async (place, work) => {
  const from = performance.now();
  try { return await work(); } finally { waits[place].push(performance.now() - from); }
};
const coupon = () => timed('coupon', () => sleep({ coupon: 900, held: 150, moved: 150 }[blocked] ?? 30));

const withConnection = async (work) => {
  const client = await timed('pool', () => pool.connect());
  try { return await timed('held', () => work(client)); } finally { client.release(); }
};
const save = (client, id) => timed('query', () => client.query('UPDATE orders SET n = n + 1 WHERE id = $1', [id]));
const handle = (id) => timed('all', async () => {
  await timed('file', () => fs.readFile(FILE));
  if (blocked === 'held' || blocked === 'before') return withConnection(async (client) => { await save(client, id); await coupon(); });
  await coupon();
  return withConnection((client) => save(client, id));
});

const spin = (ms) => { const until = performance.now() + ms; while (performance.now() < until); };
const holdRows = async (client, ms) => {
  await client.query('BEGIN; UPDATE orders SET n = n');
  await sleep(ms);
  await client.query('COMMIT');
};
// 이름 붙은 파이프를 읽으려고 열면, 쓰는 쪽이 열 때까지 스레드가 CPU 없이 멈춘다. 멈춘 디스크를 흉내 낸다.
const stickThreads = async (ms) => {
  const opening = Array.from({ length: 4 }, () => fs.open(STUCK, 'r'));
  await sleep(ms);
  const writer = openSync(STUCK, constants.O_RDWR);
  await Promise.all(opening.map(async (one) => (await one).close()));
  closeSync(writer);
};
const other = new pg.Client();
const trouble = { loop: () => spin(400), file: () => stickThreads(700), lock: () => holdRows(other, 600) }[blocked] ?? (() => {});

await fs.writeFile(FILE, 'x'.repeat(4096));
execFileSync('mkfifo', [STUCK]);
await other.connect();
await Promise.all(Array.from({ length: 5 }, () => pool.query('SELECT pg_sleep(0.05)')));
const loop = monitorEventLoopDelay({ resolution: 10 });
loop.enable();
const [cpu, from] = [process.cpuUsage(), performance.now()];
const jobs = [];
for (let i = 0; i < SECONDS * PER_SECOND; i += 1) {
  if (i % PER_SECOND === 10) jobs.push(trouble());
  jobs.push(handle((i * 37) % 1000));
  await sleep(Math.max(0, from + ((i + 1) * 1000) / PER_SECOND - performance.now()));
}
const used = process.cpuUsage(cpu);
const share = (used.user + used.system) / 1000 / (performance.now() - from) / CORES;
await Promise.all(jobs);
await fs.unlink(STUCK);
report({ cpu: Math.round(share * 100), loop: Math.round(loop.percentile(99) / 1e6), ...Object.fromEntries(Object.entries(waits).map(([place, list]) => [place, p99(list)])) });
await Promise.all([pool.end(), other.end()]);
