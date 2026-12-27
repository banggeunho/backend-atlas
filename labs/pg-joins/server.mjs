// 설정을 바꿔 가며 일회용 PostgreSQL 컨테이너를 띄운다. 차례는 부르는 쪽이 정한다.
import { spawnSync } from 'node:child_process';
import { statfsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LABS = fileURLToPath(new URL('..', import.meta.url));
const GIB = 1024 ** 3;
const BASE = {
  shared_buffers: '128MB', max_wal_size: '256MB', autovacuum: 'off', temp_file_limit: '300MB',
  max_parallel_workers_per_gather: 0, max_parallel_maintenance_workers: 0, statement_timeout: '60s', timezone: 'UTC',
};

const docker = (args, input) => {
  const { status, stdout, stderr } = spawnSync('docker', args, { input, encoding: 'utf8', timeout: 120_000 });
  if (status !== 0) throw new Error(`docker ${args.slice(0, 3).join(' ')} 실패(${status})\n${stderr}`);
  return { stdout: stdout.trim(), stderr };
};
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const waitReady = (name, left = 120) => {
  if (spawnSync('docker', ['exec', name, 'pg_isready', '-q', '-h', '127.0.0.1']).status === 0) return;
  if (left === 0) throw new Error('서버가 60초 안에 준비되지 않음');
  wait(500);
  waitReady(name, left - 1);
};

export const start = (name, image, settings = {}) => {
  const { bavail, bsize } = statfsSync(LABS);
  if (bavail * bsize < 8 * GIB) throw new Error('디스크 여유가 8GiB보다 적음');
  const flags = Object.entries({ ...BASE, ...settings }).flatMap(([key, value]) => ['-c', `${key}=${value}`]);
  docker(['run', '-d', '--rm', '--name', name, '--network', 'none', '--memory', '512m', '--memory-swap', '512m',
    '--cpus', '2', '--pids-limit', '100', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-v', `${LABS}:/labs:ro`,
    '--entrypoint', 'timeout', image, '600', 'docker-entrypoint.sh', 'postgres', ...flags]);
  let peak = 0;
  const psql = (args, input) => {
    const { stdout } = docker(['exec', '-i', name, 'psql', '-X', '-q', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', ...args], input);
    const used = Number(docker(['exec', name, 'du', '-sk', '/var/lib/postgresql']).stdout.split('\t')[0]) * 1024;
    peak = Math.max(peak, used);
    if (used > GIB) throw new Error(`데이터 폴더가 1GiB를 넘음: ${used}`);
    return stdout;
  };
  return {
    ready: () => waitReady(name),
    file: (path, vars = {}) => psql([...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`]), '-f', `/labs/${path}`]),
    sql: (text) => psql(['-At'], text),
    log: () => docker(['logs', name]).stderr,
    peak: () => peak,
    stop: () => docker(['rm', '-f', '-v', name]),
  };
};
