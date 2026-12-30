import { arrivals, seeded } from '../cap-common/random.mjs';

// 정한 값: 100만 토큰에 넣는 글 5,000원, 쓰는 글 25,000원. 저장된 앞부분은 넣는 값의 10%, 작은 모델은 모두 10분의 1.
export const PRICE = { input: 5000, output: 25000, kept: 500 };
export const ASK = { fixed: 6000, changing: 2000, output: 500 };

export const won = ({ fixed, changing, output }, { kept = 0, price = PRICE } = {}) =>
  (fixed * (kept * price.kept + (1 - kept) * price.input) + changing * price.input + output * price.output) / 1e6;

const small = { input: PRICE.input / 10, output: PRICE.output / 10, kept: PRICE.kept / 10 };
const LEVERS = [
  ['지금', won(ASK)],
  ['답을 절반으로', won({ ...ASK, output: 250 })],
  ['바뀌는 글을 절반으로', won({ ...ASK, changing: 1000 })],
  ['앞부분 다시 쓰기 (열에 아홉)', won(ASK, { kept: 0.9 })],
  ['쉬운 질문 60%를 작은 모델로', 0.4 * won(ASK) + 0.6 * won(ASK, { price: small })],
];

// 표 1. 질문 하나의 값과 하루 만 건일 때 한 달 값.
export function T1() {
  return LEVERS.map(([name, one]) => [name, `${one.toFixed(1)}원`, `${Math.round((one * 10000 * 30) / 10000).toLocaleString('en-US')}만 원`, `${Math.round((one / LEVERS[0][1]) * 100)}%`]);
}

export const BUDGET = 100000;
const MOST = 200;

// 초마다 50건, 하나에 10초가 걸리고 진짜 값은 40~160원이다. 예산은 하루 10만 원.
export function spend(way) {
  const random = seeded(9);
  const starts = arrivals(random, 50, 600).map((at) => ({ at, real: 40 + random() * 120 }));
  const ends = [];
  let used = 0;
  let held = 0;
  let ran = 0;
  const settle = (now) => { while (ends.length && ends[0].at + 10 <= now) { const one = ends.shift(); used += one.real; if (way === 'hold') held -= MOST; } };
  for (const one of starts) {
    settle(one.at);
    const ok = { none: true, after: used < BUDGET, hold: used + held + MOST <= BUDGET }[way];
    if (!ok) continue;
    if (way === 'hold') held += MOST;
    ran += 1;
    ends.push(one);
  }
  settle(Infinity);
  return { used, ran };
}

// 표 2. 10분 동안 몰린 요청과 하루 예산 10만 원.
export function T2() {
  return [['막지 않음', 'none'], ['끝난 뒤 더하고, 시작할 때 봄', 'after'], ['가장 비싼 값으로 먼저 잡아 둠', 'hold']]
    .map(([name, way]) => { const { used, ran } = spend(way); return [name, `${ran.toLocaleString('en-US')}건`, `${Math.round(used).toLocaleString('en-US')}원`]; });
}
