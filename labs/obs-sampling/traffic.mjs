// 요청 10만 건을 흉내 내고, 고르는 방법마다 무엇이 남는지 센다.
import { seeded } from '../collect-common/random.mjs';

const SERVERS = 4;
const hex = (random, digits) => Array.from({ length: digits }, () => Math.floor(random() * 16).toString(16)).join('');

// 요청 하나는 서버 넷을 거치고, 천에 하나는 실패하며, 백에 하나는 느리다.
export const makeRequests = (count, seed = 7) => {
  const random = seeded(seed);
  return Array.from({ length: count }, () => ({
    traceId: hex(random, 32),
    failed: random() < 0.001,
    ms: random() < 0.01 ? 2000 + 1000 * random() : 50 + 200 * random(),
    dice: Array.from({ length: SERVERS }, random),
  }));
};

// kept(request)는 서버 넷 가운데 남긴 수와, 하나를 몇 건으로 셀지를 돌려준다.
export const score = (requests, kept) => {
  const seen = requests.map((request) => ({ ...request, ...kept(request) })).filter(({ servers }) => servers > 0);
  const whole = seen.filter(({ servers }) => servers === SERVERS);
  const sum = (list, value) => list.reduce((total, one) => total + value(one), 0);
  return {
    spans: sum(seen, ({ servers }) => servers) / (requests.length * SERVERS),
    failed: whole.filter(({ failed }) => failed).length,
    rate: sum(seen.filter(({ failed }) => failed), () => 1) / seen.length,
    weighted: sum(seen.filter(({ failed }) => failed), ({ weight }) => weight) / sum(seen, ({ weight }) => weight),
  };
};
export const SERVER_COUNT = SERVERS;

// 실패한 추적의 구간이 모두 도착하는 데 걸린 시간(초). 대부분은 짧고, 다시 시도하거나 작업 큐를 거치면 길다.
export const arrivals = (count, seed = 9) => {
  const random = seeded(seed);
  return Array.from({ length: count }, () => {
    const roll = random();
    if (roll < 0.8) return 0.2 + 2 * random();
    if (roll < 0.95) return 5 + 20 * random();
    return 60 + 540 * random();
  });
};
