// 반년치 배포와 멈춤 기록(지어낸 것)에서 서비스 짝이 얼마나 함께 움직였는지 센다.
import { pickOne, seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/12-merge-back');
export const { togetherShare } = await book.evaluate('곁에 짝이 있던 몫', {}, ['togetherShare']).catch(() => ({}));

const [WEEKS, DAY, HOUR] = [26, 1440, 60];
// 평일 10시부터 18시 사이의 한 시각(분)
const workTime = (random) => (pickOne(random, WEEKS) * 7 + pickOne(random, 5)) * DAY + 10 * HOUR + pickOne(random, 8 * HOUR);
const anyTime = (random) => pickOne(random, WEEKS * 7 * DAY);
const sorted = (times) => times.sort((a, b) => a - b);

// [횟수, 함께 움직인 서비스들]
const DEPLOYS = [[90, ['주문']], [9, ['쿠폰']], [52, ['주문', '쿠폰']], [38, ['결제']], [7, ['주문', '결제']], [55, ['알림']], [4, ['주문', '알림']], [240, ['검색']], [3, ['주문', '검색']]];
const STOPS = [[4, ['주문']], [1, ['쿠폰']], [11, ['주문', '쿠폰']], [3, ['결제']], [2, ['주문', '결제']], [6, ['알림']], [5, ['검색']]];
const spread = (plan, timeOf, gap, random) => {
  const log = { 주문: [], 쿠폰: [], 결제: [], 알림: [], 검색: [] };
  const joint = [];
  for (const [count, names] of plan) for (let i = 0; i < count; i += 1) {
    const at = timeOf(random);
    names.forEach((name, order) => log[name].push(at + order * (1 + pickOne(random, gap))));
    joint.push(names);
  }
  Object.values(log).forEach(sorted);
  return { log, joint };
};
export const makeLogs = (seed = 12) => {
  const random = seeded(seed);
  return { deploys: spread(DEPLOYS, workTime, 40, random), stops: spread(STOPS, anyTime, 5, random) };
};

export const PAIRS = [['쿠폰', '주문'], ['결제', '주문'], ['알림', '주문'], ['검색', '주문']];
const percent = (part) => `${Math.round(part * 100)}%`;
// 같은 요일, 같은 시각으로 일주일 단위로 밀어 우연히 겹치는 몫을 잰다
const byChance = (mine, theirs) => {
  const shares = Array.from({ length: WEEKS - 1 }, (_, i) => togetherShare(mine, theirs.map((at) => (at + (i + 1) * 7 * DAY) % (WEEKS * 7 * DAY)).sort((a, b) => a - b), HOUR));
  return shares.reduce((sum, one) => sum + one, 0) / shares.length;
};
export const T1 = () => {
  const { deploys, stops } = makeLogs();
  return PAIRS.map(([a, b]) => [`${a} → ${b}`, percent(togetherShare(deploys.log[a], deploys.log[b], HOUR)), percent(byChance(deploys.log[a], deploys.log[b])), `${stops.log[a].length}번 가운데 ${Math.round(togetherShare(stops.log[a], stops.log[b], 10) * stops.log[a].length)}번`]);
};

// 짝을 합치면 맞춰 하던 배포는 하나가 되고, 혼자 하던 배포는 상대까지 다시 시작한다
export const T2 = () => {
  const { joint } = makeLogs().deploys;
  return PAIRS.map(([a, b]) => {
    const both = joint.filter((names) => names.includes(a) && names.includes(b)).length;
    const alone = joint.filter((names) => names.includes(a) !== names.includes(b)).length;
    return [`${a} + ${b}`, `${both}번`, `${alone}번`];
  });
};
