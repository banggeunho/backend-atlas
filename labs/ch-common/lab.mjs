// ClickHouse 하나를 띄우고 끝나면 지운다. 호스트의 127.0.0.1에만 연다.
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const IMAGE = 'clickhouse:26.8';
const PASSWORD = 'lab';
const CONFIG = fileURLToPath(new URL('./lab.xml', import.meta.url));
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 300_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const waitReady = async (url, id) => {
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    const ok = await fetch(`${url}/ping`).then((res) => res.ok, () => false);
    if (ok) return;
    await sleep(200);
  }
  throw new Error(`ClickHouse가 뜨지 않음: ${docker('logs', '--tail', '20', id)}`);
};
const plain = (value) => (typeof value === 'string' && /^-?\d{1,15}$/.test(value) ? Number(value) : value);

export const startClickhouse = async ({ memory = 512, lifetime = 420 } = {}) => {
  const id = docker('run', '-d', '--rm', '--name', `node-ch-lab-${process.pid}`, '--memory', `${memory}m`, '--memory-swap', `${memory}m`, '--cpus', '2', '--pids-limit', '1000',
    '--ulimit', 'nofile=65536:65536', '-e', `CLICKHOUSE_PASSWORD=${PASSWORD}`, '-v', `${CONFIG}:/etc/clickhouse-server/config.d/lab.xml:ro`,
    '-p', '127.0.0.1::8123', '--entrypoint', 'timeout', IMAGE, String(lifetime), '/entrypoint.sh');
  const stop = () => { try { docker('rm', '-f', '-v', id); } catch { /* 이미 없는 컨테이너 */ } };
  let url;
  try {
    url = `http://${docker('port', id, '8123/tcp').split('\n')[0]}`;
    await waitReady(url, id);
  } catch (error) { stop(); throw error; }

  // 거절도 실험의 결과라 오류로 던지지 않고 돌려준다
  const raw = async (sql, { settings = {}, body } = {}) => {
    const query = new URLSearchParams({ ...settings, ...(body === undefined ? {} : { query: sql }) });
    const res = await fetch(`${url}/?${query}`, { method: 'POST', headers: { 'accept-encoding': 'identity', 'x-clickhouse-user': 'default', 'x-clickhouse-key': PASSWORD }, body: body ?? sql });
    const text = await res.text();
    return { ok: res.ok && !/^Code: \d+/m.test(text), text, summary: JSON.parse(res.headers.get('x-clickhouse-summary') ?? '{}'), code: Number(res.headers.get('x-clickhouse-exception-code') ?? 0) };
  };
  const run = async (sql, options) => {
    const got = await raw(sql, options);
    if (!got.ok) throw new Error(`${got.text.slice(0, 400)}\n${sql.slice(0, 300)}`);
    return got;
  };
  const rows = async (sql, options) => (await run(`${sql.trim().replace(/;$/, '')}\nFORMAT JSONEachRow`, options)).text.split('\n').filter(Boolean)
    .map((line) => Object.fromEntries(Object.entries(JSON.parse(line)).map(([key, value]) => [key, plain(value)])));
  /** 조회 하나가 읽은 줄, 바이트, 쓴 메모리. query_log에 적힌 값이다 */
  const cost = async (sql, { settings = {} } = {}) => {
    const mark = `cost-${process.pid}-${Math.random().toString(36).slice(2)}`;
    await run(`${sql.trim().replace(/;$/, '')}\nFORMAT Null`, { settings: { ...settings, log_comment: mark, use_query_cache: 0, use_query_condition_cache: 0 } });
    await run('SYSTEM FLUSH LOGS');
    const [row] = await rows(`SELECT read_rows, read_bytes, memory_usage, query_duration_ms AS ms FROM system.query_log WHERE type = 'QueryFinish' AND log_comment = '${mark}'`);
    return row;
  };
  return { raw, run, rows, one: async (sql, options) => (await rows(sql, options))[0], cost, stop, docker: (...args) => docker('exec', id, ...args) };
};

/** 장면마다 새로 띄우지 않고 한 서버를 나눠 쓴다. 데이터베이스를 따로 만들어 섞이지 않게 한다 */
export const withClickhouse = async (work, options) => {
  const ch = await startClickhouse(options);
  try { return await work(ch); } finally { ch.stop(); }
};
