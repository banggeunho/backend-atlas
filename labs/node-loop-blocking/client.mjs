import http from 'node:http';
import { pause, percentile, sendEvery } from './stats.mjs';

const SERVER = 'http://server:3000';
const DURATION_MS = 10_000;
const agent = new http.Agent({ keepAlive: true });

const get = (path) =>
  new Promise((resolve, reject) => {
    const startedAt = performance.now();
    const request = http.get(SERVER + path, { agent, timeout: 10_000 }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk)).once('error', reject);
      response.once('end', () => (response.statusCode === 200 ? resolve({ body: Buffer.concat(chunks), ms: performance.now() - startedAt }) : reject(new Error(`${path}: ${response.statusCode}`))));
    });
    request.once('timeout', () => request.destroy(new Error(`${path}: 시간 초과`))).once('error', reject);
  });

const waitReady = async (left = 50) => {
  try {
    await get('/health');
  } catch (error) {
    if (left === 0) throw error;
    await pause(200);
    await waitReady(left - 1);
  }
};

// 막힌 구간의 어느 자리에나 고르게 도착하도록 1초와 나누어떨어지지 않는 간격으로 보낸다.
const measure = async (extra = async () => []) => {
  await get('/evidence/start');
  const [checks, others] = await Promise.all([sendEvery({ intervalMs: 13, durationMs: DURATION_MS, send: () => get('/health') }), extra()]);
  const evidence = JSON.parse((await get('/evidence/finish')).body);
  const waits = checks.map((check) => check.ms);
  return { waits, evidence, others: others.map((other) => other.ms) };
};

const row = (cells) => console.log(cells.map((cell) => (typeof cell === 'number' ? cell.toFixed(1) : cell)).join('\t'));
const healthOf = (waits) => [percentile(waits, 50), percentile(waits, 95), percentile(waits, 100)];
const loopOf = (e) => [e.loopPercent, e.delayMeanMs, e.delayP99Ms, e.delayMaxMs];
const LOOP_TITLES = ['이용률', '지연 평균', '지연 p99', '지연 최대'];

const LENGTHS = [
  { name: '계산 없음' },
  { name: '2ms씩 80번', ms: 2, every: 10 },
  { name: '20ms씩 10번', ms: 20, every: 100 },
  { name: '200ms씩 1번', ms: 200, every: 1_000 },
];

const lengths = async () => {
  row(['1초에', '헬스 p50', '헬스 p95', '헬스 최대', ...LOOP_TITLES, '표본']);
  for (const { name, ms, every } of LENGTHS) {
    if (ms) await get(`/block/start?ms=${ms}&every=${every}`);
    const { waits, evidence } = await measure();
    if (ms) await get('/block/stop');
    row([name, ...healthOf(waits), ...loopOf(evidence), String(waits.length)]);
    await pause(300);
  }
};

const METHODS = ['whole', 'page', 'split', 'worker-copy', 'worker'];

const methods = async () => {
  row(['방법', '목록 p50', '헬스 p50', '헬스 p95', '헬스 최대', ...LOOP_TITLES, '목록 크기']);
  for (const name of METHODS) {
    for (let i = 0; i < 5; i += 1) await get(`/feed/${name}`);
    const size = (await get(`/feed/${name}`)).body.length;
    const ask = () => sendEvery({ intervalMs: 1_000, durationMs: DURATION_MS, send: () => get(`/feed/${name}`) });
    const { waits, evidence, others } = await measure(ask);
    row([name, percentile(others, 50), ...healthOf(waits), ...loopOf(evidence), String(size)]);
    await pause(300);
  }
};

await waitReady();
for (let i = 0; i < 300; i += 1) await get('/health');
await { lengths, methods }[process.argv[2]]();
agent.destroy();
