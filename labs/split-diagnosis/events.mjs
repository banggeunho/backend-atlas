// 하루치 주문의 저장, 결제, 취소를 순서대로 늘어놓고, 고장마다 새 DB에 닿지 않은 것을 고른다.
import { seeded } from '../cap-common/random.mjs';

const MINUTE = 60;
const at = (hour, minute = 0) => (hour * 60 + minute) * MINUTE;
export const END = at(24);

const lifeOf = (random, no) => {
  const placed = Math.floor(random() * END);
  const paid = placed + Math.ceil(random() * 40 * MINUTE);
  const events = [
    { no, at: placed, kind: 'place', amount: 1000 + Math.floor(random() * 90) * 1000 },
    { no, at: paid, kind: 'pay' },
  ];
  return random() < 0.05 ? [...events, { no, at: paid + Math.ceil(random() * 60 * MINUTE), kind: 'erase' }] : events;
};

export const makeEvents = (orders = 20_000, seed = 3) => {
  const random = seeded(seed);
  return Array.from({ length: orders }, (_, i) => lifeOf(random, i + 1)).flat()
    .filter(({ at: when }) => when < END).sort((a, b) => a.at - b.at || a.no - b.no);
};

const both = () => ({ old: true, fresh: true });
const between = (when, from, to) => when >= from && when < to;
const chance = seeded(17);

// 저장마다 옛 DB와 새 DB 가운데 어디에 닿았는지 답한다.
export const FAULTS = {
  // 새 DB가 3분 늦게 따라오고 있다.
  late: { route: ({ at: when }) => ({ old: true, fresh: when < END - 3 * MINUTE }) },
  // 사진을 찍고 20분 뒤부터의 변경만 받았다.
  gap: { route: ({ at: when }) => ({ old: true, fresh: !between(when, at(9), at(9, 20)) }) },
  // 두 DB에 따로 쓰고, 새 DB에 쓰는 것이 가끔 실패했다.
  dual: { route: () => ({ old: true, fresh: chance() >= 0.01 }) },
  // 지우는 일을 옮기지 않았다.
  erase: { route: ({ kind }) => ({ old: true, fresh: kind !== 'erase' }) },
  // 6시에 전환하며 5분 동안 두 DB가 함께 저장을 받았다. 앞뒤로 흐르는 것은 없다.
  split: { until: at(18, 5), route: ({ at: when, no }) => (when < at(18) ? both() : { old: no % 2 === 0, fresh: no % 2 === 1 }) },
  // 시각을 아홉 시간 어긋나게 옮겼다.
  convert: { route: both, shift: 9 * 60 * MINUTE },
};
