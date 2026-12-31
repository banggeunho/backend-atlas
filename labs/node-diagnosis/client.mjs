import { Agent } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { call } from './call.mjs';
import { createRandom, nextGapMs, percentile } from './stats.mjs';

// 사용: node client.mjs once <원인> <배경 설정> | node client.mjs series <배경 설정>
const { SERVER, BACKEND, RATE = '40', HEALTH_RATE = '20', LOAD_S = '10' } = process.env;
const [mode, name, setting = ''] = process.argv.slice(2);
const agent = new Agent({ keepAlive: true });
const control = new Agent({ keepAlive: true });
const ask = async (path, options = { agent: control }) =>
  JSON.parse(await call(`${SERVER}${path}`, { signal: AbortSignal.timeout(20_000), ...options }));
const waitReady = async (left = 80) => {
  if (await ask('/health').then(() => true, () => false)) return;
  if (left === 0) throw new Error('서버가 준비되지 않음');
  await pause(250);
  await waitReady(left - 1);
};
const setBackend = (query) => call(`${BACKEND}/set?${query}`);

// 앞의 답을 기다리지 않고 정해 둔 시각에 보낸다. 시간은 보내려던 시각부터 잰다.
const sendAll = async ({ path, rate, seconds, seed }) => {
  const random = createRandom(seed);
  const results = [];
  const startedAt = performance.now();
  const one = async (due) => {
    const result = {};
    results.push(result);
    try {
      const answer = await ask(path, { agent });
      Object.assign(result, { ms: performance.now() - due, fee: answer.fee });
    } catch (error) {
      result.error = error.message;
    }
    result.endedAt = performance.now();
  };
  const running = [];
  for (let due = startedAt; due < startedAt + seconds * 1_000; due += nextGapMs(rate, random)) {
    const wait = due - performance.now();
    if (wait > 1) await pause(wait);
    running.push(one(due));
  }
  await Promise.all(running);
  return results;
};
const done = (results) => results.filter((r) => r.ms !== undefined);
const p = (values, percent) => { const v = percentile(values, percent); return v === null ? null : Math.round(v * 10) / 10; };
const summary = (results) => {
  const times = done(results).map((r) => r.ms);
  return { n: results.length, failed: results.length - times.length, p50: p(times, 50), p95: p(times, 95), max: p(times, 100) };
};
const load = (seconds, rate = Number(RATE)) => Promise.all([
  sendAll({ path: '/order', rate, seconds, seed: 7 }),
  sendAll({ path: '/health', rate: Number(HEALTH_RATE), seconds, seed: 11 }),
]);

const once = async () => {
  await load(2);
  await setBackend(setting);
  await ask(`/cause?name=${name}`);
  await load(3);
  await ask('/evidence/start');
  const [orders, healths] = await load(Number(LOAD_S));
  const evidence = await ask('/evidence/finish');
  console.log(JSON.stringify({ name, setting, order: summary(orders), health: summary(healths), ...evidence }));
};

// 서버의 지표와 같은 1초 안에 끝난 응답만 모은다. 실패한 요청도 끝난 때에 센다.
const endedIn = (results, { from, to }) => results.filter((r) => r.endedAt > from && r.endedAt <= to);
const series = async () => {
  await load(4);
  await ask('/evidence/start');
  const seconds = Number(LOAD_S);
  const rows = [];
  const slowAt = 5;
  const startedAt = performance.now();
  let from = startedAt;
  const watch = async (second = 0) => {
    if (second === slowAt) await setBackend(setting);
    if (second === seconds) return;
    await pause(Math.max(startedAt + (second + 1) * 1_000 - performance.now(), 0));
    const row = await ask('/evidence/turn').catch((error) => ({ error: error.message }));
    const to = performance.now();
    rows.push({ t: second + 1, from, to, ...row });
    from = to;
    await watch(second + 1);
  };
  const [[orders, healths]] = await Promise.all([load(seconds), watch()]);
  rows.forEach((row) => {
    const o = summary(endedIn(orders, row));
    const h = summary(endedIn(healths, row));
    console.log(JSON.stringify({ t: row.t, order: o.p95, failed: o.failed, health: h.p95, shipping: row.shipping, heap: row.heapUsed, rss: row.rss, gc: row.gcPercent, major: row.gcMajor, cpu: row.cpu, use: row.use, throttled: row.throttled, loop: row.loopUse, delay: row.loopDelayMs, error: row.error }));
  });
  console.log(JSON.stringify({ all: summary(orders), noFee: done(orders).filter((r) => r.fee === null).length }));
  await setBackend('ship=50');
  await pause(3_000);
  await load(6, 5);
  const rest = await ask('/evidence/finish');
  console.log(JSON.stringify({ afterRest: { heap: rest.heapUsed, rss: rest.rss, shipping: rest.shipping, limit: rest.limit } }));
};
await setBackend('ship=50').catch(() => {});
await waitReady();
await { once, series }[mode]();
agent.destroy();
control.destroy();
