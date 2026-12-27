import http from 'node:http';
import { keepRunning, pause, percentile, sendEvery } from './stats.mjs';

const MEMBER = 'http://member:3000';
const LOGINS = 16;
const agent = new http.Agent({ keepAlive: true });

const get = (path) =>
  new Promise((resolve, reject) => {
    const startedAt = performance.now();
    const request = http.get(MEMBER + path, { agent, timeout: 15_000 }, (response) => {
      let body = '';
      response.on('data', (chunk) => (body += chunk)).once('error', reject);
      response.once('end', () => (response.statusCode === 200 ? resolve({ body, ms: performance.now() - startedAt }) : reject(new Error(`${path}: ${response.statusCode}`))));
    });
    request.once('timeout', () => request.destroy(new Error(`${path}: 시간 초과`))).once('error', reject);
  });

const waitReady = async (left = 50) => {
  try {
    await get('/call/name');
  } catch (error) {
    if (left === 0) throw error;
    await pause(200);
    await waitReady(left - 1);
  }
};

const startLogins = () => {
  const times = [];
  const login = async () => times.push((await get('/login')).ms);
  const stops = Array.from({ length: LOGINS }, () => keepRunning(login));
  return { times, stop: () => Promise.all(stops.map((stop) => stop())) };
};

const KINDS = ['name', 'resolve', 'ip', 'reuse', 'file'];
const SLOW_INTERVAL_MS = 250;
const FAST_INTERVAL_MS = 47;
const probe = (path, intervalMs) => sendEvery({ intervalMs, durationMs: 10_000, send: () => get(path) });
const inside = async (kind, intervalMs) => (await probe(`/call/${kind}`, intervalMs)).map((result) => JSON.parse(result.body));
const print = (cells) => console.log(cells.map((cell) => (typeof cell === 'number' ? cell.toFixed(1) : cell)).join('\t'));
const both = (times) => [percentile(times, 50), percentile(times, 95)];

// 조회가 조회를 기다리게 하지 않도록 새 연결은 1초에 네 번만 맺는다.
const callTimes = async () => {
  const found = await Promise.all(KINDS.map((kind) => inside(kind, SLOW_INTERVAL_MS)));
  return found.flatMap((results) => both(results.map(({ ms }) => ms)));
};

const calls = async () => {
  print(['상황', ...KINDS.flatMap((kind) => [`${kind} p50`, `${kind} p95`])]);
  print(['평소', ...(await callTimes())]);
  const logins = startLogins();
  await pause(1_000);
  print(['로그인 몰림', ...(await callTimes())]);
  await logins.stop();
};

const methods = async () => {
  const logins = startLogins();
  await pause(1_000);
  logins.times.length = 0;
  const [names, health] = await Promise.all([inside('name', FAST_INTERVAL_MS), probe('/health', FAST_INTERVAL_MS)]);
  const done = [...logins.times];
  await logins.stop();
  const failed = names.filter(({ result }) => result === 'timeout').length;
  print(['로그인 p50', '로그인 p95', '로그인 수', '외부 p50', '외부 p95', '외부 실패 %', '헬스 p50', '헬스 p95']);
  print([...both(done), String(done.length), ...both(names.map(({ ms }) => ms)), (failed / names.length) * 100, ...both(health.map(({ ms }) => ms))]);
};

await waitReady();
for (let i = 0; i < 100; i += 1) await get('/health');
await { calls, methods }[process.argv[2]]();
agent.destroy();
