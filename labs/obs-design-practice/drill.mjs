// 작은 서비스에 고장 여섯 가지를 하나씩 내고, 남긴 기록만 보고 알아채는지와 까닭까지 가는지 본다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const SERVERS = ['주문 1', '주문 2', '주문 3', '주문 4'];
const COUPONS = ['쿠폰 1', '쿠폰 2', '쿠폰 3', '쿠폰 4'];
const between = (random, low, high) => low + (high - low) * random();

// 고장마다 요청 하나의 값을 바꾼다. truth는 우리가 아는 진짜 까닭이다.
const FAULTS = [
  { truth: '쿠폰 3: couponMs', change: (one, random) => (one.coupon === '쿠폰 3' && random() < 0.5 ? { couponMs: 3000 } : {}) },
  { truth: '모두: dbMs', change: (one, random) => (random() < 0.3 ? { dbMs: 2500 } : {}) },
  { truth: '주문 2: poolMs', change: (one, random) => (one.server === '주문 2' && random() < 0.6 ? { poolMs: 4000 } : {}) },
  { truth: '주문 3: 꺼짐', dead: '주문 3', change: () => ({}) },
  { truth: '정산 배치: 끝나지 않음', dead: '정산 배치', change: () => ({}) },
  { truth: '모두: BANK_REJECT', change: (one, random) => (random() < 0.02 ? { status: 500, errorCode: 'BANK_REJECT' } : {}) },
];

const play = ({ change, dead }, seed) => {
  const random = seeded(seed);
  const lines = Array.from({ length: 6000 }, () => {
    const one = { server: SERVERS[pickOne(random, 4)], coupon: COUPONS[pickOne(random, 4)], status: 200, errorCode: null,
      poolMs: between(random, 0, 5), dbMs: between(random, 5, 40), couponMs: between(random, 20, 60) };
    const seen = { ...one, ...change(one, random) };
    return { ...seen, ms: 20 + seen.poolMs + seen.dbMs + seen.couponMs };
  }).filter(({ server }) => server !== dead);
  return { lines, alive: [...SERVERS, '정산 배치'].filter((name) => name !== dead) };
};
const p99 = (list) => list.toSorted((a, b) => a - b)[Math.ceil(list.length * 0.99) - 1] ?? 0;
const bad = ({ status, ms }) => status >= 500 || ms > 1000;
const share = (list, key, value) => list.filter((one) => one[key] === value).length / Math.max(1, list.length);
const WAITS = ['poolMs', 'dbMs', 'couponMs'];
const longest = (list) => WAITS.map((wait) => ({ wait, ms: p99(list.map((one) => one[wait])) })).filter(({ ms }) => ms > 1000).toSorted((a, b) => b.ms - a.ms)[0]?.wait;

// 끝의 한 줄이 있으면 느리거나 실패한 것을 보통인 것과 견준다.
const fromLines = (lines, hasWaits) => {
  const [odd, usual] = [lines.filter(bad), lines.filter((one) => !bad(one))];
  const gaps = [...SERVERS.map((value) => ['server', value]), ...COUPONS.map((value) => ['coupon', value])]
    .map(([key, value]) => ({ value, gap: share(odd, key, value) - share(usual, key, value) })).toSorted((a, b) => b.gap - a.gap);
  const what = odd.find(({ errorCode }) => errorCode)?.errorCode ?? (hasWaits ? longest(odd) : '모름');
  return `${gaps[0].gap > 0.5 ? gaps[0].value : '모두'}: ${what}`;
};
// 지표만 있으면 주문 서버마다의 대기를 본다. 어느 쿠폰 서버인지와 오류의 이름은 없다.
const fromMetrics = (lines) => {
  const slow = SERVERS.map((server) => ({ server, wait: longest(lines.filter((one) => one.server === server)) })).filter(({ wait }) => wait);
  return slow.length ? `${slow.length === 1 ? slow[0].server : '모두'}: ${slow[0].wait}` : null;
};
const look = ({ lines, alive }, has) => {
  const missing = [...SERVERS, '정산 배치'].find((name) => !alive.includes(name));
  if (has.alive && missing) return { noticed: true, answer: `${missing}: ${missing === '정산 배치' ? '끝나지 않음' : '꺼짐'}` };
  const trouble = lines.filter(bad).length / lines.length > 0.01;
  const answer = trouble && (has.lines ? fromLines(lines, has.waits) : has.metrics && has.waits ? fromMetrics(lines) : null);
  return { noticed: has.metrics && trouble, answer };
};

export const ALL = { metrics: true, lines: true, waits: true, alive: true };
export const drill = (has) => {
  const seen = FAULTS.map((fault, i) => ({ truth: fault.truth, ...look(play(fault, 50 + i), has) }));
  return { noticed: seen.filter(({ noticed }) => noticed).length, solved: seen.filter(({ truth, answer }) => answer === truth).length, seen };
};
