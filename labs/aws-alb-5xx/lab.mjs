import { fork } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { createLoadBalancer } from './lb.mjs';

// 시간은 모두 10분의 1: 연결 10초, idle timeout 60초, 헬스 체크 간격 10초(ALB의 기본값은 30초).
const LIMITS = { connect: 1_000, idle: 6_000 };
const CHECK = { interval: 1_000, timeout: 500, healthy: 2, unhealthy: 2 };

const row = (cells) => console.log(cells.join('\t'));

const startApp = async (bootMs = 0, backlog = 511) => {
  const child = fork(new URL('./app.mjs', import.meta.url), [String(bootMs), String(backlog)]);
  const [port] = await once(child, 'message');
  return { child, address: { host: '127.0.0.1', port } };
};

const get = (port, path) =>
  new Promise((resolve, reject) => {
    http.get({ port, path, agent: false }, (res) => res.resume().on('end', () => resolve(res.statusCode))).on('error', reject);
  });

const closedPort = async () => {
  const { child, address } = await startApp();
  child.kill('SIGKILL');
  await once(child, 'exit');
  return address;
};

// 프로세스를 멈춰 새 연결을 받아 가지 못하게 하고, 커널의 연결 대기열을 채운다. 그 뒤의 SYN에는 답이 없다.
const fullQueue = async ({ child, address }) => {
  child.kill('SIGSTOP');
  const fillers = Array.from({ length: 4 }, () => net.connect(address).on('error', () => {}));
  await sleep(100);
  return () => fillers.forEach((socket) => socket.destroy());
};

const CASES = [
  { name: '등록된 대상 없음', path: '/products' },
  { name: '연결 거절', path: '/products', target: closedPort },
  { name: '연결 대기열 참', path: '/products', app: true, backlog: 1, prepare: fullQueue },
  { name: '응답 전에 끊음', path: '/drop', app: true },
  { name: '응답하지 않음', path: '/hang', app: true },
  { name: '서버가 503 응답', path: '/busy', app: true },
  { name: '모두 비정상', path: '/products', app: true, state: 'unhealthy' },
];

const runCase = async ({ path, app, target, backlog, prepare, state = 'healthy' }) => {
  const logs = [];
  const lb = createLoadBalancer({ limits: LIMITS, check: { ...CHECK, interval: 60_000 }, log: (l) => logs.push(l) });
  const started = app && (await startApp(0, backlog));
  const address = started ? started.address : await target?.();
  if (address) lb.register(address, state);
  const restore = await prepare?.(started);
  const status = await get(await lb.listen(), path);
  restore?.();
  lb.close();
  started?.child.kill('SIGKILL');
  if (status !== logs[0].elb) throw new Error('클라이언트와 로그의 코드가 다름');
  return logs[0];
};

const causes = async () => {
  row(['원인', '코드', '전달', '시간', '연결 오류']);
  for (const item of CASES) {
    const runs = [];
    for (let i = 0; i < 5; i += 1) runs.push(await runCase(item));
    const cells = runs.map((r) =>
      [`${r.elb}/${r.target}`, r.request < 0 ? '안 됨' : '됨', `${r.elapsed.toFixed(1)}초`, r.connectionError ? '1' : '0'].join('\t'));
    if (new Set(cells).size > 1) throw new Error(`${item.name}: 결과가 갈림 ${cells}`);
    row([item.name, cells[0]]);
  }
  console.log('\n원인마다 5번, 결과가 갈린 경우 0개');
};

const RATE_MS = 10;
const DURATION_MS = 8_000;

// 앞 응답을 기다리지 않고 10ms마다 하나씩, 아홉 번에 한 번은 오래 걸리는 요청을 보낸다.
const load = async (port) => {
  const started = performance.now();
  const sent = [];
  for (let i = 0; i * RATE_MS < DURATION_MS; i += 1) {
    await sleep(Math.max(0, started + i * RATE_MS - performance.now()));
    sent.push(get(port, i % 9 ? '/products' : '/report'));
  }
  await Promise.all(sent);
};

const count = (values) => values.reduce((sums, v) => ({ ...sums, [v]: (sums[v] ?? 0) + 1 }), {});

const untilHealthy = async (targets) => {
  while (targets.some((t) => t.state !== 'healthy')) await sleep(10);
};

const addNew = async (lb, bootMs) => {
  const apps = await Promise.all([startApp(bootMs), startApp(bootMs)]);
  const targets = apps.map((a) => lb.register(a.address));
  await untilHealthy(targets);
  return apps;
};

const drainAndStop = (lb, old, delay) =>
  Promise.all(old.map(async ({ app, target }) => {
    await lb.deregister(target, delay);
    app.child.kill('SIGTERM');
  }));

const BOOT_MS = 500;
const DEPLOYS = [
  { name: '그냥 종료', run: async (lb, old) => {
    const apps = await addNew(lb, BOOT_MS);
    old.forEach(({ app }) => app.child.kill('SIGKILL'));
    return apps;
  } },
  { name: '지연 0.5초', run: async (lb, old) => {
    const apps = await addNew(lb, BOOT_MS);
    await drainAndStop(lb, old, 500);
    return apps;
  } },
  { name: '지연 4초', run: async (lb, old) => {
    const apps = await addNew(lb, BOOT_MS);
    await drainAndStop(lb, old, 4_000);
    return apps;
  } },
  { name: '옛 서버 먼저', run: async (lb, old) => {
    await drainAndStop(lb, old, 4_000);
    return addNew(lb, BOOT_MS);
  } },
];

const runDeploy = async ({ run }) => {
  const logs = [];
  const lb = createLoadBalancer({ limits: LIMITS, check: CHECK, log: (l) => logs.push(l) });
  const apps = await Promise.all([startApp(), startApp()]);
  const old = apps.map((app) => ({ app, target: lb.register(app.address, 'healthy') }));
  const loading = load(await lb.listen());
  await sleep(1_000);
  const fresh = await run(lb, old);
  await loading;
  lb.close();
  [...apps, ...fresh].forEach(({ child }) => child.kill('SIGKILL'));
  const failed = logs.filter((l) => l.elb >= 500);
  return { codes: count(failed.map((l) => l.elb)), reasons: count(failed.map((l) => l.reason)) };
};

const range = (values) => {
  const [min, max] = [Math.min(...values), Math.max(...values)];
  return min === max ? `${min}` : `${min}~${max}`;
};

const reasonRows = (name, runs) => {
  const reasons = [...new Set(runs.flatMap((r) => Object.keys(r.reasons)))];
  return reasons.map((reason) => [name, reason, range(runs.map((r) => r.reasons[reason] ?? 0))]);
};

const deploy = async () => {
  const details = [];
  row(['배포 방법', '요청', '502', '503', '504']);
  for (const item of DEPLOYS) {
    const runs = [];
    for (let i = 0; i < 3; i += 1) runs.push(await runDeploy(item));
    const of = (code) => range(runs.map((r) => r.codes[code] ?? 0));
    row([item.name, DURATION_MS / RATE_MS, of(502), of(503), of(504)]);
    details.push(...reasonRows(item.name, runs));
  }
  console.log();
  row(['배포 방법', '실패한 이유', '건수']);
  details.forEach(row);
  console.log('\n방법마다 3번, 건수의 최소~최대');
};

const scenario = { causes, deploy }[process.argv[2] ?? 'causes'];
if (!scenario) throw new Error('사용법: node lab.mjs causes|deploy');
console.log(`Node.js ${process.version}`);
await scenario();
process.exit(0);
