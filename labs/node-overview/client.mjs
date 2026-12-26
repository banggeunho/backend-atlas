import http from 'node:http';
import { keepRunning, pause, percentile, sendEvery } from './stats.mjs';

const SERVER = 'http://server:3000';
const RECOMMEND = 'http://recommend:3000';
const PROBES = ['/health', '/image', '/recommend'];
const LOGINS = 16;
const agent = new http.Agent({ keepAlive: true });

const get = (url) =>
  new Promise((resolve, reject) => {
    const request = http.get(url, { agent, timeout: 10_000 }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk)).once('error', reject);
      response.once('end', () => (response.statusCode === 200 ? resolve(Buffer.concat(chunks).toString()) : reject(new Error(`${url}: ${response.statusCode}`))));
    });
    request.once('timeout', () => request.destroy(new Error(`${url}: 시간 초과`))).once('error', reject);
  });

const timed = async (path) => {
  const startedAt = performance.now();
  await get(SERVER + path);
  return { path, ms: performance.now() - startedAt };
};

const waitReady = async (url, left = 50) => {
  try {
    await get(url);
  } catch (error) {
    if (left === 0) throw error;
    await pause(200);
    await waitReady(url, left - 1);
  }
};

const slowRecommend = async () => {
  await get(`${RECOMMEND}/?delay=500`);
  return () => get(`${RECOMMEND}/?delay=5`);
};

const report = async () => {
  await get(`${SERVER}/report`);
  await pause(100);
};

const loginAll = () => {
  const stops = Array.from({ length: LOGINS }, () => keepRunning(() => get(`${SERVER}/login`)));
  return () => Promise.all(stops.map((stop) => stop()));
};

const CASES = [
  { name: '평소', begin: () => () => {} },
  { name: '긴 계산', begin: () => keepRunning(report) },
  { name: '로그인 몰림', begin: loginAll },
  { name: '추천 지연', begin: slowRecommend },
];

const measure = async ({ begin }) => {
  const stop = await begin();
  await pause(500);
  await get(`${SERVER}/evidence/start`);
  const results = (await Promise.all(PROBES.map((path) => sendEvery({ intervalMs: 37, durationMs: 5_000, send: () => timed(path) })))).flat();
  const evidence = JSON.parse(await get(`${SERVER}/evidence/finish`));
  await stop();
  const of = (path) => percentile(results.filter((r) => r.path === path).map((r) => r.ms), 95);
  return { responses: PROBES.map(of), evidence };
};

await Promise.all([waitReady(`${SERVER}/health`), waitReady(RECOMMEND)]);
await sendEvery({ intervalMs: 5, durationMs: 1_000, send: () => Promise.all(PROBES.map(timed)) });
console.log(['상황', '헬스 체크', '이미지', '추천', 'CPU', '루프 이용률', '루프 지연 최대', '풀 확인'].join('\t'));
for (const item of CASES) {
  const { responses, evidence: e } = await measure(item);
  console.log([item.name, ...responses.map((ms) => ms.toFixed(1)), e.cpuPercent.toFixed(0), e.loopPercent.toFixed(0), e.loopDelayMs.toFixed(1), e.poolMs.toFixed(1)].join('\t'));
}
agent.destroy();
