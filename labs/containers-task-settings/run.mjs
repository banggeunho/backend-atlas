// 사용: node run.mjs heap [오래된 영역의 한도:수집기 MiB:쉬는 ms...] | stop
// heap: 한 cgroup(태스크를 흉내 낸 컨테이너 하나) 안에서 검색 서버와 수집기를 함께 실행한다.
// stop: 45초짜리 작업을 3초쯤 한 뒤 docker stop을 부른다.
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { lastJson, readEvents, timeline } from './evidence.mjs';

const run = promisify(execFile);
const docker = async (...args) => (await run('docker', args, { timeout: 100_000, maxBuffer: 1 << 26 })).stdout;
// 이번 실행이 띄운 컨테이너의 ID만 적어 두고, 지울 때도 이 ID만 쓴다.
const started = new Set();
const remove = async (id) => {
  await docker('rm', '-f', id).catch(() => {});
  started.delete(id);
};

const start = async (command, env = {}) => {
  const id = (await docker('run', '-d', '--name', `containers-task-settings-${process.pid}-${Date.now()}`, '--cpus', process.env.CPUS ?? '1',
  '--memory', '512m', '--memory-swap', '512m', '--pids-limit', '100', '--network', 'none',
  ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
  '-v', `${import.meta.dirname}:/lab:ro`, 'node:26.15.1-slim', ...command)).trim();
  started.add(id);
  return id;
};

const logs = async (id) => {
  const { stdout, stderr } = await run('docker', ['logs', id], { maxBuffer: 1 << 26 });
  return stdout + stderr;
};
const waitReady = async (id) => {
  for (let i = 0; i < 100; i += 1) {
    if ((await logs(id)).includes('ready')) return;
    await sleep(100);
  }
  throw new Error(`준비되지 않음: ${await logs(id)}`);
};

const collect = async (id, since) => {
  const until = String(Math.ceil(Date.now() / 1000) + 1);
  const format = '{{.TimeNano}} {{.Action}} {{or (index .Actor.Attributes "signal") "-"}} {{or (index .Actor.Attributes "exitCode") "-"}}';
  const events = readEvents(await docker('events', '--since', since, '--until', until,
    '--filter', `container=${id}`, '--filter', 'event=kill', '--filter', 'event=die', '--filter', 'event=oom', '--format', format));
  const state = JSON.parse(await docker('inspect', '-f', '{{json .State}}', id));
  return { exitCode: state.ExitCode, oomKilled: state.OOMKilled, ...timeline(events) };
};

const holdMemory = async (id, mib) => {
  const collector = spawn('docker', ['exec', '-e', `HOLD=${mib}`, id, 'node', '/lab/collector.mjs']);
  await Promise.race([once(collector.stdout, 'data'), sleep(10_000).then(() => { throw new Error('수집기가 준비되지 않음'); })]);
  return collector;
};

// 설정은 "힙 한도:수집기 MiB:검색 사이에 쉬는 ms"다. 수집기가 0이면 띄우지 않는다.
const shared = async (setting) => {
  const [heap, hold, pause] = setting.split(':');
  const since = String(Math.floor(Date.now() / 1000));
  const id = await start(['node', `--max-old-space-size=${heap}`, '/lab/search.mjs'], { SECONDS: process.env.SECONDS ?? 20, PAUSE: pause });
  await waitReady(id);
  const collector = Number(hold) ? await holdMemory(id, hold) : null;
  await docker('exec', id, 'touch', '/tmp/start');
  const timer = setTimeout(() => remove(id), 60_000);
  await docker('wait', id);
  clearTimeout(timer);
  collector?.kill();
  const output = await logs(id);
  console.log(JSON.stringify({ setting, ...(await collect(id, since)), app: lastJson(output), v8Error: /heap out of memory/.test(output) }));
  await remove(id);
};

const stopOnce = async ({ grace, limit }) => {
  const since = String(Math.floor(Date.now() / 1000));
  const id = await start(['node', '/lab/settle.mjs'], { JOB: 45, LIMIT: limit });
  await waitReady(id);
  await sleep(3000);
  await docker('stop', '-t', String(grace), id);
  console.log(JSON.stringify({ grace, limit, ...(await collect(id, since)), log: (await logs(id)).trim().split('\n') }));
  await remove(id);
};

const DEFAULTS = ['2048:100:40', '2048:100:0', '2048:0:0', '256:100:0'];
const commands = {
  heap: async (...settings) => { for (const setting of settings.length ? settings : DEFAULTS) await shared(setting); },
  stop: async () => {
    for (const setting of [{ grace: 30, limit: 0 }, { grace: 30, limit: 25 }, { grace: 60, limit: 55 }]) await stopOnce(setting);
  },
};
const [command, ...args] = process.argv.slice(2);
if (!commands[command]) throw new Error('쓸 수 있는 명령: heap, stop');
try { await commands[command](...args); } finally { for (const id of started) await remove(id); }
