import { setTimeout as pause } from 'node:timers/promises';
import { createClient } from './http.mjs';
import { countBy, percentile } from './stats.mjs';

const [name, photosPerSecond, measureSeconds = '20', bigPhoto] = process.argv.slice(2);
const HOSTS = process.env.HOSTS.split(',');
const ORDER_GAP_MS = 20;
const WARMUP_MS = 3_000;
const MEASURE_MS = Number(measureSeconds) * 1_000;
const PATIENCE_MS = 5_000;
const client = createClient(PATIENCE_MS);

const waitReady = async (host, left = 100) => {
  const { status } = await client.send('GET', host, '/health').catch(() => ({ status: 0 }));
  if (status === 200) return;
  if (left === 0) throw new Error(`${host}가 준비되지 않음`);
  await pause(200);
  await waitReady(host, left - 1);
};

const ask = async (path, sentAt) => {
  const { status } = await client.send('POST', 'server', path).catch((error) => ({ status: error.name === 'AbortError' ? '시간 초과' : error.code }));
  return { status, sentAt, ms: performance.now() - sentAt };
};

// 앞의 답을 기다리지 않고 정한 때마다 보낸다. 보낸 때는 실제로 보낸 시각이 아니라 보내기로 한 시각이라 밀린 시간도 들어간다.
const sendEvery = async (gapMs, startedAt, endAt, pathOf) => {
  const answers = [];
  for (let i = 0; startedAt + i * gapMs < endAt; i += 1) {
    const due = startedAt + i * gapMs;
    await pause(Math.max(due - performance.now(), 0));
    answers.push(ask(pathOf(i), due));
  }
  return Promise.all(answers);
};

const readAll = async () => {
  const seen = await Promise.all(HOSTS.map((host) => client.send('GET', host, '/usage').then(({ body }) => JSON.parse(body), () => undefined)));
  return seen;
};
const between = (before, after) =>
  after.map((now, i) => {
    if (!now || !before[i]) return `${HOSTS[i]} 읽지 못함`;
    const cpus = (now.cpuUs - before[i].cpuUs) / (now.atUs - before[i].atUs);
    const stuck = ((now.throttled - before[i].throttled) / Math.max(now.periods - before[i].periods, 1)) * 100;
    return `${HOSTS[i]} CPU ${cpus.toFixed(2)} 막힌 주기 ${stuck.toFixed(0)}% anon ${now.anonMiB.toFixed(0)}MiB`;
  });

// 메모리는 잰 구간 동안 1초마다 읽어 가장 큰 값을 남긴다.
const watchMemory = async (from, endAt) => {
  const highest = HOSTS.map(() => ({ anonMiB: 0, totalMiB: 0 }));
  for (let at = from; at < endAt; at += 1_000) {
    await pause(Math.max(at - performance.now(), 0));
    (await readAll()).forEach((now, i) => {
      if (now) for (const key of Object.keys(highest[i])) highest[i][key] = Math.max(highest[i][key], Math.round(now[key]));
    });
  }
  return Object.fromEntries(HOSTS.map((host, i) => [host, highest[i]]));
};
const readLeft = async () => (process.env.QUEUE ? JSON.parse((await client.send('GET', 'queue', '/left')).body) : undefined);

const sendPhotos = (startedAt, endAt) => {
  const perSecond = Number(photosPerSecond);
  if (perSecond === 0) return [];
  // 주문의 박자와 늘 같은 자리에서 만나지 않게 조금 어긋나게 보낸다
  return sendEvery(1_000 / perSecond + 1.7, startedAt + 7, endAt, (i) => `/photo/${i}`);
};
const sendBig = async (at) => {
  if (!bigPhoto) return undefined;
  await pause(at - performance.now());
  return ask(`/photo/999/${bigPhoto}`, at);
};

const within = (answers, from, to) => answers.filter(({ sentAt }) => sentAt >= from && sentAt < to);
const summary = (answers) => {
  const ok = answers.filter(({ status }) => status === 200 || status === 202);
  const times = ok.map(({ ms }) => ms);
  const at = (percent) => (times.length ? percentile(times, percent).toFixed(1) : '-');
  return { statuses: countBy(answers, ({ status }) => status), p50: at(50), p95: at(95), p99: at(99), max: at(100) };
};

const measure = async () => {
  const startedAt = performance.now();
  const from = startedAt + WARMUP_MS;
  const endAt = from + MEASURE_MS;
  const orders = sendEvery(ORDER_GAP_MS, startedAt, endAt, (i) => `/order/${i}`);
  const photos = Promise.resolve(sendPhotos(startedAt, endAt));
  const big = sendBig(from + 1_000);
  await pause(from - performance.now());
  const fromClock = Date.now();
  const memory = watchMemory(from, endAt);
  const leftBefore = await readLeft();
  const before = await readAll();
  await pause(endAt - performance.now());
  const endClock = Date.now();
  const leftAfter = await readLeft();
  const after = await readAll();
  const measuredOrders = within(await orders, from, endAt);
  const print = (label, value) => console.log([name, label, JSON.stringify(value)].join('\t'));
  print('주문', summary(measuredOrders));
  print('사진', summary(within(await photos, from, endAt)));
  print('자원', between(before, after));
  print('구간', [fromClock, endClock]);
  print('메모리 최대', await memory);
  print('큐', [leftBefore ?? null, leftAfter ?? null]);
  const bigAnswer = await big;
  if (!bigAnswer) return;
  const failed = measuredOrders.filter(({ status }) => status !== 200);
  print('큰 사진', bigAnswer);
  print('실패한 주문의 구간 ms', failed.length ? [failed[0].sentAt - from - 1_000, failed.at(-1).sentAt - from - 1_000] : []);
};

await Promise.all(['server', ...HOSTS].map((host) => waitReady(host)));
await measure();
client.close();
