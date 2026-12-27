// 컨테이너 하나와 psql 연결 여러 개. 1~3장의 실습이 함께 쓴다.
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const COMMON = fileURLToPath(new URL('./', import.meta.url));
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 540_000, stdio: ['ignore', 'pipe', 'pipe'] });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const waitFor = async (check, what, limit = 20_000) => {
  const until = Date.now() + limit;
  while (Date.now() < until) {
    const found = await check();
    if (found) return found;
    await pause(50);
  }
  throw new Error(`기다렸지만 되지 않음: ${what}`);
};

const isReady = (name) => {
  try {
    return docker('exec', name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XAtc', 'SELECT 1').trim() === '1';
  } catch {
    return false;
  }
};

export const startServer = async ({ name, image = 'postgres:19.0-trixie', settings = {}, lifetime = 900 }) => {
  const options = Object.entries({ shared_buffers: '128MB', max_wal_size: '256MB', temp_file_limit: '512MB', ...settings });
  docker('run', '-d', '--name', name, '--memory', '512m', '--memory-swap', '512m', '--pids-limit', '200', '--network', 'none',
    '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-v', `${COMMON}:/common:ro`, image,
    'timeout', String(lifetime), 'docker-entrypoint.sh', 'postgres', ...options.flatMap(([key, value]) => ['-c', `${key}=${value}`]));
  const stop = () => docker('rm', '-f', '-v', name);
  try {
    await waitFor(() => isReady(name), `${name} 준비`, 60_000);
  } catch (error) {
    stop();
    throw error;
  }
  return { name, stop };
};

export const runFile = (server, file, variables = {}) =>
  docker('exec', server.name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-Xq', '-v', 'ON_ERROR_STOP=1',
    ...Object.entries(variables).flatMap(([key, value]) => ['-v', `${key}=${value}`]), '-f', `/common/${file}`);

export const dataBytes = (server) => Number(docker('exec', server.name, 'du', '-sb', '/var/lib/postgresql').split('\t')[0]);

const parse = (lines) => {
  const [code, message] = lines.at(-1).split('\u0001').slice(1);
  return { code, message, rows: lines.slice(0, -1).filter(Boolean).map((line) => line.split('|')) };
};

// psql 하나가 DB 연결 하나다. run은 문장이 끝날 때 { rows, code, message }를 돌려준다.
export const connect = async (server, timeout = '60s') => {
  const child = spawn('docker', ['exec', '-i', server.name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XqAt'], { stdio: ['pipe', 'pipe', 'pipe'] });
  // 결과는 표준 출력, 오류와 INFO는 표준 오류로 온다. 양쪽에 표시를 남겨 둘 다 도착한 뒤에 돌려준다.
  const streams = { out: { buffer: '', lines: [], done: [] }, err: { buffer: '', lines: [], done: [] } };
  const waiting = [];
  const settle = () => {
    if (!streams.out.done.length || !streams.err.done.length) return;
    const [lines, notices] = [streams.out.done.shift(), streams.err.done.shift()];
    waiting.shift().resolve({ ...parse(lines), notices: notices.slice(0, -1).join('\n') });
  };
  const collect = (stream) => (chunk) => {
    const parts = (stream.buffer + chunk).split('\n');
    stream.buffer = parts.pop();
    for (const line of parts) {
      stream.lines.push(line);
      if (line.startsWith('\u0001')) stream.done.push(stream.lines.splice(0));
    }
    settle();
  };
  child.stdout.on('data', collect(streams.out));
  child.stderr.on('data', collect(streams.err));
  child.on('exit', () => waiting.forEach(({ reject }) => reject(new Error(`psql이 끝남: ${streams.err.lines.join(' ')}`))));
  const run = (sql) => new Promise((resolve, reject) => {
    waiting.push({ resolve, reject });
    child.stdin.write(`${sql};\n\\echo '\u0001':SQLSTATE'\u0001':LAST_ERROR_MESSAGE\n\\warn '\u0001'\n`);
  });
  const query = async (sql) => {
    const result = await run(sql);
    if (result.code !== '00000') throw new Error(`${result.code} ${result.message}\n${sql}`);
    return result.rows;
  };
  await query(`SET statement_timeout = '${timeout}'`);
  const [[pid]] = await query('SELECT pg_backend_pid()');
  return { run, query, pid, value: async (sql) => (await query(sql))[0][0], close: () => child.stdin.end() };
};
