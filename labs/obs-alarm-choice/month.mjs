// 한 달의 실패를 분마다 만들고, 규칙마다 사람을 몇 번 깨우고 무엇을 놓치는지 센다.
import { pickOne, seeded } from '../collect-common/random.mjs';

export const [MINUTES, PER_MINUTE, ALLOWED] = [30 * 1440, 200, 0.001];
export const TROUBLES = {
  short: { from: 5 * 1440 + 600, minutes: 10, rate: 1 },
  middle: { from: 14 * 1440 + 900, minutes: 60, rate: 0.05 },
  slow: { from: 21 * 1440, minutes: 2 * 1440, rate: 0.004 },
};
const inside = ({ from, minutes }, at) => at >= from && at < from + minutes;
// 1분짜리 튐 40번. 배포나 네트워크의 잠깐 끊김처럼 사람이 할 일이 없다.
const blips = (random) => new Set(Array.from({ length: 40 }, () => pickOne(random, MINUTES)));

export const makeMonth = (seed = 5) => {
  const random = seeded(seed);
  const spikes = blips(random);
  const rateAt = (at) => 0.0003 + (spikes.has(at) ? 0.1 : 0) + Object.values(TROUBLES).reduce((sum, one) => sum + (inside(one, at) ? one.rate : 0), 0);
  // 앞에서부터 더한 실패 수. 창의 합을 바로 구한다.
  const totals = [0];
  for (let at = 0; at < MINUTES; at += 1) {
    const chance = rateAt(at);
    let failed = 0;
    for (let i = 0; i < PER_MINUTE; i += 1) failed += random() < chance;
    totals.push(totals[at] + failed);
  }
  return totals;
};
// at에서 끝나는 창의 실패율. 한 달이 막 시작했을 때는 앞을 0으로 본다.
export const rateIn = (totals, at, minutes) => (totals[at + 1] - totals[Math.max(0, at + 1 - minutes)]) / (minutes * PER_MINUTE);

// act(rateOf)가 '깨움'이나 '낮에 봄'을 돌려준다. 그 답이 바뀔 때만 알린다.
export const run = (totals, act) => {
  const alerts = [];
  let was = null;
  for (let at = 0; at < MINUTES; at += 1) {
    const now = act((minutes) => rateIn(totals, at, minutes));
    if (now && now !== was) alerts.push({ at, act: now });
    was = now;
  }
  return alerts;
};
export const firstAfter = (alerts, { from, minutes }) => alerts.find(({ at }) => at >= from && at < from + minutes + 60);
