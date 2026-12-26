// 가상의 쇼핑몰을 위한 가정이다. 서버를 재지 않고 식과 가상 시간으로만 계산한다.
import { fileURLToPath } from 'node:url';
import { createQuotaLoop } from './quota.mjs';
import { createRandom } from './random.mjs';

export const DEFAULTS = {
  orders: 300, // 행사 때 주문(초당)
  servers: 3,
  cpuMs: 4, // 주문 하나가 이벤트 루프에서 쓰는 CPU 시간
  containerCpuMs: 5, // 런타임의 다른 스레드까지 합친 CPU 시간
  cpuLimit: 1,
  otherMs: 96, // 계산과 결제를 뺀 나머지 기다림. 셋을 더하면 0.2초다
  payMs: 100,
  slowMs: 6_000,
  baseMemory: 160, // 주문이 없을 때의 anon(MiB)
  kernelMemory: 24,
  fileMemory: 96, // 자주 읽는 상품 파일(MiB)
  orderMemory: 1, // 처리 중인 주문 하나가 더 쓰는 메모리(MiB)
  memoryLimit: 512,
  baseFiles: 40,
  orderFiles: 2,
  fileLimit: 1_024,
  cap: 100, // 서버 한 대가 동시에 처리하는 주문
};

export const cpuNeeded = ({ orders, cpuMs }) => (orders * cpuMs) / 1_000;
export const staySeconds = (a, payMs = a.payMs) => (a.cpuMs + a.otherMs + payMs) / 1_000;
export const averageInFlight = (a, payMs = a.payMs) => (a.orders / a.servers) * staySeconds(a, payMs);
export const filesFor = (a, count) => a.baseFiles + a.orderFiles * count;
// 파일 캐시는 비울 수 있으므로 꼭 있어야 하는 메모리와 따로 센다.
export const fixedMemory = (a, count) => a.baseMemory + a.kernelMemory + a.orderMemory * count;
export const memoryFor = (a, count) => fixedMemory(a, count) + a.fileMemory;

const brokenLimits = (a, count) => {
  const limits = {
    캐시: memoryFor(a, count) > a.memoryLimit,
    메모리: fixedMemory(a, count) > a.memoryLimit,
    fd: filesFor(a, count) > a.fileLimit,
  };
  return Object.keys(limits).filter((name) => limits[name]);
};

export const evenTimes = (perSecond, seconds) =>
  Array.from({ length: perSecond * seconds }, (_, i) => i / perSecond);

// 0.1초 단위로 몰린다. 평균은 같고, 주문이 있는 동안에는 times배로 온다.
export const burstTimes = (perSecond, seconds, times, random) => {
  const slices = Array.from({ length: seconds * 10 }, (_, i) => i / 10);
  return slices
    .filter(() => random() < 1 / times)
    .flatMap((start) => randomTimes(perSecond * times, 0.1, random).map((at) => start + at));
};

// 서로 관계없이 오는 주문. 짧은 순간에 몰리기도 한다.
export const randomTimes = (perSecond, seconds, random) => {
  const next = () => -Math.log(1 - random()) / perSecond;
  const times = [];
  for (let at = next(); at < seconds; at += next()) times.push(at);
  return times;
};

// CPU 한도에 막히지 않는 이벤트 루프.
const createFreeLoop = ({ cpuMs }) => {
  let free = 0;
  const compute = (at) => {
    free = Math.max(free, at) + cpuMs / 1_000;
    return free;
  };
  return { compute };
};

const createServer = ({ cap, waitAt, loop }) => {
  let ends = [];
  return (at) => {
    ends = ends.filter((end) => end > at);
    if (ends.length >= cap) return { accepted: false };
    const computed = loop.compute(at);
    const end = computed + waitAt(computed);
    ends.push(end);
    return { accepted: true, count: ends.length, response: end - at };
  };
};

const percentile = (values, ratio) => {
  const sorted = values.toSorted((x, y) => x - y);
  return sorted[Math.ceil(sorted.length * ratio) - 1];
};

// 서버 한 대. 이벤트 루프 하나를 차례로 쓴 뒤 나머지를 기다린다.
export const simulate = (a, { cap = Infinity, slowFrom = 10, slowUntil = 40, times = evenTimes(a.orders / a.servers, 60), loop = createFreeLoop(a) } = {}) => {
  const isSlow = (at) => at >= slowFrom && at < slowUntil;
  const waitAt = (at) => (a.otherMs + (isSlow(at) ? a.slowMs : a.payMs)) / 1_000;
  const receive = createServer({ cap, waitAt, loop });
  const results = times.map((at) => ({ at, slow: isSlow(at), ...receive(at) }));
  const accepted = results.filter((r) => r.accepted);
  const rejected = results.filter((r) => !r.accepted);
  const firstOver = (limit) => accepted.find((r) => brokenLimits(a, r.count).includes(limit));
  const after = (limit) => (firstOver(limit) ? firstOver(limit).at - slowFrom : null);
  return {
    peak: accepted.reduce((peak, { count }) => Math.max(peak, count), 0),
    accepted: accepted.length,
    rejected: rejected.length,
    slowArrived: results.filter((r) => r.slow).length,
    slowAccepted: accepted.filter((r) => r.slow).length,
    response99: percentile(accepted.map((r) => r.response), 0.99),
    rejectedAfterSlow: rejected.filter((r) => r.at >= slowUntil).length,
    lastRejected: rejected.at(-1)?.at ?? null,
    over: { 캐시: after('캐시'), 메모리: after('메모리'), fd: after('fd') },
  };
};

// 결제가 느려지지 않는 날, 몰리는 주문까지 넣어 거절이 있는지 본다.
export const simulateSteady = (a, { cap, seed, seconds = 600 }) =>
  simulate(a, {
    cap, slowFrom: Infinity, slowUntil: Infinity,
    times: randomTimes(a.orders / a.servers, seconds, createRandom(seed)),
  });

// 100ms마다 정해지는 CPU 몫까지 넣은 응답 시간. burst가 1보다 크면 그만큼 몰려서 온다.
export const simulateLimited = (a, { seed, burst = 1, seconds = 600 }) => {
  const random = createRandom(seed);
  const perSecond = a.orders / a.servers;
  const times = burst > 1 ? burstTimes(perSecond, seconds, burst, random) : randomTimes(perSecond, seconds, random);
  const loop = createQuotaLoop(a);
  const run = simulate(a, { cap: a.cap, slowFrom: Infinity, slowUntil: Infinity, times, loop });
  return { ...run, throttled: loop.throttledPeriods() / (seconds * 10) };
};

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

const steadyLine = (name, a, cap) => {
  const runs = SEEDS.map((seed) => simulateSteady(a, { cap, seed }));
  return [name, '평균', averageInFlight(a).toFixed(0), '상한', cap, '가장 큰 수', Math.max(...runs.map((r) => r.peak)),
    '거절', runs.map((r) => r.rejected).join(','), '메모리', memoryFor(a, cap), 'fd', filesFor(a, cap)];
};

const range = (values, digits) => `${Math.min(...values).toFixed(digits)}~${Math.max(...values).toFixed(digits)}`;

const limitedLine = (name, a, burst) => {
  const runs = SEEDS.map((seed) => simulateLimited(a, { seed, burst }));
  return [name, '한도', a.cpuLimit, '몰림', burst, '막힌 주기(%)', range(runs.map((r) => r.throttled * 100), 1),
    '99%(초)', range(runs.map((r) => r.response99), 2), '거절(%)', range(runs.map((r) => (r.rejected / (r.accepted + r.rejected)) * 100), 2)];
};

const report = (a) => {
  const lost = { ...a, servers: a.servers - 1 };
  const measured = { ...lost, cpuMs: 4.5, containerCpuMs: 5.5 };
  const slow = averageInFlight(a, a.slowMs);
  const lines = [
    ['CPU', cpuNeeded(a), '한 대', cpuNeeded(a) / a.servers, '한 대를 잃으면', cpuNeeded(a) / lost.servers],
    ['처리 중 전체', a.orders * staySeconds(a), '느릴 때 전체', a.orders * staySeconds(a, a.slowMs)],
    ['느릴 때 한 대', slow, '메모리', memoryFor(a, slow), 'fd', filesFor(a, slow)],
    ['상한 없음', JSON.stringify(simulate(a))],
    ['상한 있음', JSON.stringify(simulate(a, { cap: a.cap }))],
    ['지금 한 대, 느린 결제', JSON.stringify(simulate({ ...a, servers: 1 }, { slowFrom: 1, times: evenTimes(a.orders, 20) }))],
    ['상한에서', '메모리', memoryFor(a, a.cap), 'fd', filesFor(a, a.cap)],
    steadyLine('한 대를 잃음', lost, a.cap),
    steadyLine('한 대를 잃고 결제 1.2초', { ...lost, payMs: 1_200 }, 270),
    steadyLine('한 대를 잃고 결제 2초', { ...lost, payMs: 2_000 }, 420),
    limitedLine('설계 값', lost, 1),
    ...[1, 2, 3].flatMap((burst) => [1, 1.5].map((cpuLimit) => limitedLine('부하 시험 값', { ...measured, cpuLimit }, burst))),
    limitedLine('세 대, 부하 시험 값', { ...measured, servers: a.servers }, 1),
  ];
  lines.forEach((line) => console.log(line.join('\t')));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) report(DEFAULTS);
