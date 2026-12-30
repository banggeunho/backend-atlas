// 네 가지 틀림을 일으키고, 어제와의 비교와 표본이 무엇을 알아채는지 본다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const [COUNT, GROUPS] = [2000, 20];
const groupOf = (id) => id % GROUPS;
const isSample = (id) => id < GROUPS * 3; // 분류마다 셋
// real: 판매처의 진짜 값, read: 우리가 읽은 값
export const EVENTS = {
  tenth: { read: (price) => Math.round(price / 10) },
  sale: { real: (price, id, random) => (random() < 0.3 ? Math.round(price / 2) : price) },
  oneGroup: { read: (price, id) => (groupOf(id) === 7 ? Math.round(price / 10) : price) },
  drift: { days: 30, read: (price, id, day) => Math.round(price * 1.01 ** day) },
};
const ordinary = (price, random) => (random() < 0.03 ? Math.round(price * (0.95 + random() * 0.1)) : price);

export const play = ({ days = 1, real = (price) => price, read = (price) => price }, { shapeOf, mustHold }) => {
  const random = seeded(12);
  let truth = Array.from({ length: COUNT }, () => 10_000 + pickOne(random, 90_000));
  let known = truth; // 정상이라고 본 마지막 결과
  let latest = truth;
  const seen = { all: false, group: false, sample: 0 };
  for (let day = 1; day <= days; day += 1) {
    truth = truth.map((price, id) => real(ordinary(price, random), id, random));
    const now = truth.map((price, id) => read(price, id, day));
    const pairs = now.map((price, id) => ({ id, before: known[id], now: price }));
    const groups = Array.from({ length: GROUPS }, (_, group) => pairs.filter(({ id }) => groupOf(id) === group));
    const [all, group] = [mustHold(shapeOf(pairs, pairs.length)), groups.some((some) => mustHold(shapeOf(some, some.length)))];
    seen.all ||= all;
    seen.group ||= group;
    latest = now;
    if (!all && !group) known = now;
  }
  seen.sample = latest.filter((price, id) => isSample(id) && price !== truth[id]).length;
  return seen;
};
