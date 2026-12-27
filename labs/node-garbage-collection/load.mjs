import { Agent, get } from 'node:http';
import { once } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import { percentile } from './stats.mjs';

// 1초에 RATE개씩 정해진 간격으로 요청한다. 앞의 답이 늦어도 다음 요청을 제때 보낸다.
const { RATE = '100', WARM_S = '5', SECONDS = '20', REST_S = '0' } = process.env;
const BASE = 'http://node-gc-server:8080';
const agent = new Agent({ keepAlive: true });

const call = async (path) => {
  const request = get(`${BASE}${path}`, { agent, timeout: 10_000 });
  request.on('timeout', () => request.destroy(new Error('제한 시간')));
  const [response] = await once(request, 'response');
  const text = (await response.toArray()).join('');
  if (response.statusCode !== 200) throw new Error(`응답 ${response.statusCode}`);
  return text;
};
const waitReady = async (left = 60) => {
  const ready = await call('/health').then(() => true, () => false);
  if (ready) return;
  if (left === 0) throw new Error('서버가 준비되지 않음');
  await pause(250);
  await waitReady(left - 1);
};
let seed = 0;
const timed = async (due, results) => {
  try {
    await call(`/list?seed=${(seed += 1)}`);
    results.times.push(performance.now() - due);
  } catch {
    results.failed += 1;
  }
};
const send = async (seconds) => {
  const results = { times: [], failed: 0 };
  const startedAt = performance.now();
  const running = [];
  for (let i = 0; i < seconds * Number(RATE); i += 1) {
    const due = startedAt + (i * 1_000) / Number(RATE);
    const wait = due - performance.now();
    if (wait > 0) await pause(wait);
    running.push(timed(due, results));
  }
  await Promise.all(running);
  return results;
};

await waitReady();
await send(Number(WARM_S));
await call('/reset');
const { times, failed } = await send(Number(SECONDS));
const server = JSON.parse(await call('/stats').catch(() => '{}'));
const ms = (percent) => (times.length ? Math.round(percentile(times, percent) * 10) / 10 : null);
console.log(JSON.stringify({ done: times.length, failed, p50: ms(50), p95: ms(95), p99: ms(99), max: ms(100), ...server }));
if (Number(REST_S)) {
  await pause(Number(REST_S) * 1_000);
  const { now } = JSON.parse(await call('/stats'));
  console.log(JSON.stringify({ afterRest: now }));
}
agent.destroy();
