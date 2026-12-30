import { percentile, seeded } from '../cap-common/random.mjs';

export const ANSWERS = 5000;
export const BAD = { before: 0.04, after: 0.12 };

// 하루에 보는 수, 나쁜 답일 때와 좋은 답일 때 그 신호가 켜질 확률.
export const SIGNALS = {
  '요청 오류': { count: ANSWERS, bad: 0.005, good: 0.005 },
  '“도움 안 됨” 누름': { count: ANSWERS, bad: 0.05, good: 0.008 },
  '상담원에게 넘어감': { count: ANSWERS, bad: 0.3, good: 0.06 },
  '하루 30개를 사람이 매김': { count: 30, bad: 1, good: 0 },
  '하루 200개를 사람이 매김': { count: 200, bad: 1, good: 0 },
};

export const share = ({ bad, good }, wrong) => wrong * bad + (1 - wrong) * good;
export const over = (hits, count, usual) => hits / count > usual + 3 * Math.sqrt((usual * (1 - usual)) / count);

function firstDay(signal, random) {
  const usual = share(signal, BAD.before);
  const now = share(signal, BAD.after);
  for (let day = 1; day <= 10; day += 1) {
    let hits = 0;
    for (let i = 0; i < signal.count; i += 1) if (random() < now) hits += 1;
    if (over(hits, signal.count, usual)) return day;
  }
  return 11;
}

const percent = (value) => `${(value * 100).toFixed(1)}%`;

// 표 1. 틀린 답이 4%에서 12%로 늘었을 때, 신호마다 알아챈 날.
export function T1() {
  return Object.entries(SIGNALS).map(([name, signal]) => {
    const random = seeded(17);
    const days = Array.from({ length: 200 }, () => firstDay(signal, random));
    const half = percentile(days, 50);
    return [name, percent(share(signal, BAD.before)), percent(share(signal, BAD.after)), half > 10 ? '못 알아챔' : `${half}일째`, `${Math.round((days.filter((day) => day > 10).length / 200) * 100)}%`];
  });
}
