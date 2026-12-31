// DB 컨테이너와 Node.js 컨테이너를 함께 띄우고 치운다. 호스트에서 쓴다.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const LABS = fileURLToPath(new URL('../', import.meta.url));
const CONTENT = fileURLToPath(new URL('../../content/', import.meta.url));
const MODULES = fileURLToPath(new URL('./node_modules/', import.meta.url));
const MEMORY_LIMIT = 512;
const TIMED_OUT = 143;

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'] });
const flags = (option, values) => Object.entries(values).flatMap(([key, value]) => [option, `${key}=${value}`]);
const box = (name, memory, pids) => ['run', '-d', '--rm', '--name', name, '--memory', `${memory}m`, '--memory-swap', `${memory}m`, '--pids-limit', String(pids)];

const checkOptions = ({ name, dbMemory, appMemory }) => {
  if (!/^node-pg-(tx|batch)-[a-z0-9-]+$/.test(name)) throw new Error(`컨테이너 이름은 node-pg-tx-나 node-pg-batch-로 시작해야 함: ${name}`);
  if (dbMemory + appMemory > MEMORY_LIMIT) throw new Error(`두 컨테이너의 메모리가 ${MEMORY_LIMIT}MiB를 넘음`);
  if (!existsSync(MODULES)) throw new Error('패키지가 없음: labs/tx-common에서 npm ci --ignore-scripts를 먼저 실행');
};

const startDb = (name, { image, dbMemory, lifetime, settings }) =>
  docker(...box(name, dbMemory, 200), '--network', 'none', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-v', `${LABS}:/work/labs:ro`, image,
    'timeout', String(lifetime), 'docker-entrypoint.sh', 'postgres', ...flags('-c', { max_wal_size: '256MB', temp_file_limit: '512MB', ...settings }));

const startApp = (name, db, { appMemory, lifetime }) =>
  docker(...box(name, appMemory, 64), '--network', `container:${db}`, '--read-only', '--init',
    '-v', `${LABS}:/work/labs:ro`, '-v', `${CONTENT}:/work/content:ro`, '-v', `${MODULES}:/work/node_modules:ro`,
    ...flags('-e', { PGHOST: '127.0.0.1', PGUSER: 'postgres', PGDATABASE: 'postgres' }), 'node:24.22.2-alpine', 'sleep', String(lifetime));

const isReady = (db) => {
  try {
    return docker('exec', db, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XAtc', 'SELECT 1').trim() === '1';
  } catch {
    return false;
  }
};
const waitReady = async (db) => {
  for (let i = 0; i < 150; i += 1) {
    if (isReady(db)) return;
    await sleep(200);
  }
  throw new Error(`${db}가 준비되지 않음`);
};

const collect = (stream) => {
  const chunks = [];
  stream.on('data', (chunk) => chunks.push(chunk));
  return () => Buffer.concat(chunks).toString();
};
// 스스로 143으로 끝난 프로그램과 구분하려고 지난 시간도 본다.
const finish = (child, label, limit) => {
  const [out, err, startedAt] = [collect(child.stdout), collect(child.stderr), Date.now()];
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, timedOut: code === TIMED_OUT && Date.now() - startedAt >= limit * 1000, out: out(), err: err(), label }));
  });
};
const parseReport = ({ code, timedOut, out, err, label }) => {
  if (timedOut) throw new Error(`${label}: 바깥의 시간 제한으로 끝남\n${out}${err}`);
  if (code !== 0) throw new Error(`${label}: ${code}(으)로 끝남\n${out}${err}`);
  return JSON.parse(out.trim().split('\n').at(-1));
};

// 도중에 끊겨도 이 프로그램이 띄운 실습을 모두 치운다.
const running = new Set();
const stopAll = () => { [...running].forEach((stop) => stop()); process.exit(TIMED_OUT); };
const watchSignals = () => ['SIGINT', 'SIGTERM', 'SIGHUP']
  .filter((signal) => !process.listeners(signal).includes(stopAll)).forEach((signal) => process.on(signal, stopAll));

export const startLab = async (options) => {
  const lab = { image: process.env.LAB_IMAGE ?? 'postgres:19.0-trixie', settings: {}, dbMemory: 320, appMemory: 192, lifetime: 300, ...options };
  checkOptions(lab);
  const [db, app] = [`${lab.name}-db`, `${lab.name}-app`];
  // 이름으로 지우면 이름이 겹친 남의 컨테이너까지 지우므로, 띄울 때 받은 ID만 지운다.
  const mine = [];
  const stop = () => {
    mine.splice(0).reverse().forEach((id) => {
      try { docker('rm', '-f', '-v', id); } catch { /* 이미 없는 컨테이너 */ }
    });
    running.delete(stop);
  };
  running.add(stop);
  watchSignals();

  const psql = (...args) => docker('exec', db, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1', ...args).trim();
  // 끝나기를 기다리지 않는다. 도중에 죽이거나 여러 프로세스를 함께 띄울 때 쓴다.
  const start = (file, args = [], limit = 60) => {
    const child = spawn('docker', ['exec', app, 'timeout', String(limit), 'node', `/work/labs/${file}`, ...args.map(String)], { stdio: ['ignore', 'pipe', 'pipe'] });
    return finish(child, `${file} ${args.join(' ')}`, limit);
  };
  try {
    mine.push(startDb(db, lab).trim());
    await waitReady(db);
    mine.push(startApp(app, db, lab).trim());
  } catch (error) {
    stop();
    throw error;
  }
  return {
    db, app, stop, start,
    run: async (file, ...args) => parseReport(await start(file, args)),
    sql: (text) => psql('-c', text),
    sqlFile: (file, variables = {}) => psql(...flags('-v', variables), '-f', `/work/labs/${file}`),
    inDb: (...command) => docker('exec', db, ...command),
    inApp: (...command) => docker('exec', app, ...command),
    dataMiB: () => Number(docker('exec', db, 'du', '-sm', '/var/lib/postgresql').split('\t')[0]),
  };
};
