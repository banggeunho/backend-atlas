import http from 'node:http';
import { SPLITS } from './split.mjs';

const SERVER = 'http://server:3000';
const INTERVAL_MS = 20;
const agent = new http.Agent({ keepAlive: true });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const get = (path) =>
  new Promise((resolve, reject) => {
    const startedAt = performance.now();
    const request = http.get(SERVER + path, { agent, timeout: 15_000 }, (response) => {
      let body = '';
      response.on('data', (chunk) => (body += chunk)).once('error', reject);
      response.once('end', () => (response.statusCode === 200 ? resolve({ body, startedAt, ms: performance.now() - startedAt }) : reject(new Error(`${path}: ${response.statusCode}`))));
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

const measure = async (name) => {
  let working = true;
  const job = get(`/issue/${name}`).finally(() => (working = false));
  const checks = [];
  while (working) {
    checks.push(get('/health'));
    await pause(INTERVAL_MS);
  }
  const { jobMs, progress } = JSON.parse((await job).body);
  const waits = (await Promise.all(checks)).map((check) => check.ms);
  return { jobMs, progress, longestMs: Math.max(...waits), checks: waits.length };
};

await waitReady();
for (let i = 0; i < 200; i += 1) await get('/health');
console.log(['나눈 방법', '발급', '가장 오래 기다린 헬스 체크', '진행 기록', '헬스 체크 수'].join('\t'));
for (const name of Object.keys(SPLITS)) {
  const { jobMs, longestMs, progress, checks } = await measure(name);
  console.log([name, `${Math.round(jobMs)}ms`, `${longestMs.toFixed(1)}ms`, `${progress}번`, checks].join('\t'));
  await pause(200);
}
agent.destroy();
