import http from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { createPicker } from './pick.mjs';
import { cpusUsed, percentile, within } from './stats.mjs';

const TARGETS = process.env.TARGETS.split(',');
const PICK = process.env.PICK || 'turn';
const USERS = 16;
const WARMUP_MS = 2_000;
const MEASURE_MS = 8_000;

const get = (target, path, agent) =>
  new Promise((resolve, reject) => {
    const startedAt = performance.now();
    const request = http.get({ host: target, port: 8080, path, agent, timeout: 10_000 }, (response) => {
      const chunks = [];
      response.on('error', reject).on('data', (chunk) => chunks.push(chunk));
      response.on('end', () =>
        resolve({ status: response.statusCode, pid: response.headers['x-pid'], body: Buffer.concat(chunks).toString(), ms: performance.now() - startedAt }),
      );
    });
    request.on('timeout', () => request.destroy(new Error('10초 넘음'))).on('error', reject);
  });

const waitReady = async (target, left = 100) => {
  try {
    const { status } = await get(target, '/similar/1', false);
    if (status !== 200) throw new Error(`준비 안 됨 ${status}`);
  } catch (error) {
    if (left === 0) throw error;
    await pause(200);
    await waitReady(target, left - 1);
  }
};

const readUsage = async () => {
  const all = await Promise.all(TARGETS.map((target) => get(target, '/usage', false)));
  return all.map(({ body }) => JSON.parse(body));
};
const sumOf = (each, key) => each.reduce((total, one) => total + one[key], 0);

// 요청마다 새 연결을 맺는다. 대상은 차례로(turn), 또는 진행 중인 요청이 가장 적은 곳으로(least) 고른다.
const runUsers = (seen, isOver, picker) => {
  let sent = 0;
  const user = async () => {
    while (!isOver()) {
      sent += 1;
      const { status, ms } = await picker.use((target) => get(target, `/similar/${(sent * 37) % 1000}`, false));
      seen.push({ status, ms, at: performance.now() });
    }
  };
  return Promise.all(Array.from({ length: USERS }, user));
};
const probeHealth = async (seen, isOver, picker) => {
  const sent = [];
  while (!isOver()) {
    sent.push(picker.use((target) => get(target, '/health', false)).then(({ ms }) => seen.push({ ms, at: performance.now() })));
    await pause(47);
  }
  await Promise.all(sent);
};

const print = (cells) => console.log(cells.map((cell) => (typeof cell === 'number' ? cell.toFixed(1) : cell)).join('\t'));

const load = async () => {
  const calls = [];
  const health = [];
  let over = false;
  const users = createPicker(TARGETS, PICK);
  const probes = PICK === 'least' ? users : createPicker(TARGETS, PICK);
  const running = Promise.all([runUsers(calls, () => over, users), probeHealth(health, () => over, probes)]);
  await pause(WARMUP_MS);
  const before = await readUsage();
  const startedAt = performance.now();
  await pause(MEASURE_MS);
  const endedAt = performance.now();
  const after = await readUsage();
  over = true;
  await running;
  const counted = within(calls, startedAt, endedAt);
  const checked = within(health, startedAt, endedAt).map(({ ms }) => ms);
  const failed = counted.filter(({ status }) => status !== 200).length;
  const times = counted.map(({ ms }) => ms);
  const grown = (key) => sumOf(after, key) - sumOf(before, key);
  print(['구성', '1초에', '실패', 'p50', 'p95', '헬스 p50', '헬스 p95', 'CPU 개', '막힌 주기 %', 'anon MiB', 'availableParallelism']);
  print([
    process.argv[3], counted.length / ((endedAt - startedAt) / 1000), String(failed), percentile(times, 50), percentile(times, 95),
    percentile(checked, 50), percentile(checked, 95), cpusUsed(before, after).toFixed(2),
    (grown('throttled') / Math.max(grown('periods'), 1)) * 100, sumOf(after, 'anonMiB'), String(after[0].cpus),
  ]);
};

// cluster는 연결을 나누는지 요청을 나누는지 본다. 연결 두 개를 재사용한 경우와 매번 새로 맺은 경우를 견준다.
const connections = async () => {
  print(['연결', '프로세스마다 받은 요청']);
  const count = async (name, agent) => {
    const seen = new Map();
    const user = async () => {
      for (let i = 0; i < 100; i += 1) {
        const { pid } = await get(TARGETS[0], '/health', agent);
        seen.set(pid, (seen.get(pid) ?? 0) + 1);
      }
    };
    await Promise.all([user(), user()]);
    print([name, [...seen.values()].join(' / ')]);
  };
  const agent = new http.Agent({ keepAlive: true, maxSockets: 2 });
  await count('연결 2개를 재사용', agent);
  await count('요청마다 새 연결', false);
  agent.destroy();
};

await Promise.all(TARGETS.map((target) => waitReady(target)));
await { load, connections }[process.argv[2]]();
