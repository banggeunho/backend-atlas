import { mean, seeded } from '../cap-common/random.mjs';

const PIECES = 2000;
const ASKED = 500;
const TOP = 10;
const SHARE = 0.05;

function asked(random) {
  const pieces = Array.from({ length: PIECES }, () => ({ mine: random() < SHARE, score: random() }));
  return pieces.sort((a, b) => b.score - a.score);
}

const WAYS = {
  '거르지 않음': (ranked) => ranked.slice(0, TOP),
  '찾은 뒤 거름': (ranked) => ranked.slice(0, TOP).filter((one) => one.mine),
  '찾을 때 거름': (ranked) => ranked.filter((one) => one.mine).slice(0, TOP),
};

// 표 1. 볼 수 있는 조각이 5%일 때, 거르는 자리에 따라 모델에 간 조각.
export function T1() {
  return Object.entries(WAYS).map(([name, way]) => {
    const random = seeded(11);
    const runs = Array.from({ length: ASKED }, () => way(asked(random)));
    const mine = mean(runs.map((run) => run.filter((one) => one.mine).length));
    const others = mean(runs.map((run) => run.filter((one) => !one.mine).length));
    const empty = runs.filter((run) => !run.some((one) => one.mine)).length;
    return [name, `${others.toFixed(1)}개`, `${mine.toFixed(1)}개`, `${Math.round((empty / ASKED) * 100)}%`];
  });
}

const DAY = 24 * 60;
// 하루 동안 권한이 40번 거둬지고, 질문 20,000개가 고르게 온다. 질문 하나는 문서 1,000개 가운데 다섯을 본다.
export function leaks({ every, recheck }) {
  const random = seeded(5);
  const taken = new Map(Array.from({ length: 40 }, () => [Math.floor(random() * 1000), random() * DAY]));
  const synced = (at) => (every ? Math.ceil(at / every) * every : at);
  let leaked = 0;
  for (let i = 0; i < 20000; i += 1) {
    const now = random() * DAY;
    const seen = Array.from({ length: 5 }, () => Math.floor(random() * 1000));
    const stale = seen.some((doc) => taken.has(doc) && now >= taken.get(doc) && now < synced(taken.get(doc)));
    if (stale && !recheck) leaked += 1;
  }
  return leaked;
}

// 표 2. 권한의 사본을 맞추는 간격과 새어 나간 질문.
export function T2() {
  return [['하루에 한 번', { every: DAY }], ['한 시간마다', { every: 60 }], ['5분마다', { every: 5 }], ['5분마다, 보내기 전 다시 확인', { every: 5, recheck: true }]]
    .map(([name, way]) => [name, `${leaks(way)}건`]);
}
