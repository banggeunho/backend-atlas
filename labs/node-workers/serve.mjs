import cluster from 'node:cluster';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { availableParallelism } from 'node:os';
import { createPool } from './pool.mjs';
import { buildTable, findSimilar } from './table.mjs';

const MODE = process.env.MODE;
const SIZE = Number(process.env.SIZE ?? 4);
const FILE = new URL('./similar-worker.mjs', import.meta.url);

const onMain = () => {
  const table = buildTable();
  return async (id) => findSimilar(table, id);
};
const onWorkers = (workerData) => {
  const pool = createPool({ file: FILE, size: SIZE, maxWaiting: 1_000, workerData });
  return pool.run;
};
const onShared = () => onWorkers({ shared: buildTable(undefined, SharedArrayBuffer).buffer });

const readStat = async (path) => {
  const text = await readFile(path, 'utf8');
  return Object.fromEntries(text.trim().split('\n').map((line) => line.split(' ')).map(([key, value]) => [key, Number(value)]));
};
const readUsage = async () => {
  const memory = await readStat('/sys/fs/cgroup/memory.stat');
  const cpu = await readStat('/sys/fs/cgroup/cpu.stat');
  // 부르는 쪽이 CPU를 실제로 잰 구간으로 나눌 수 있게 읽은 시각도 알린다. 이 시계는 프로세스가 달라도 같다.
  const atUs = Number(process.hrtime.bigint() / 1_000n);
  return { atUs, anonMiB: memory.anon / 1024 / 1024, cpuUs: cpu.usage_usec, throttled: cpu.nr_throttled, periods: cpu.nr_periods, cpus: availableParallelism() };
};

const serve = (similar) => {
  const answer = async (url, response) => {
    if (url === '/health') return response.end('ok');
    if (url === '/usage') return response.end(JSON.stringify(await readUsage()));
    return response.end(JSON.stringify(await similar(Number(url.split('/')[2]))));
  };
  const server = createServer((request, response) => {
    response.setHeader('x-pid', process.pid);
    answer(request.url, response).catch((error) => {
      response.statusCode = 503;
      response.end(error.message);
    });
  });
  server.listen(8080);
};

const startCluster = () => {
  if (!cluster.isPrimary) return serve(onMain());
  for (let i = 0; i < SIZE; i += 1) cluster.fork();
};

const START = {
  main: () => serve(onMain()),
  workers: () => serve(onWorkers({})),
  shared: () => serve(onShared()),
  cluster: startCluster,
};
START[MODE]();
