// 스무여드레 동안의 변경을 하루 단위로 돌린다. 판매처의 지금 값과 견줘 센다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const PRODUCTS = 7000;
const DAYS = 28;
const QUIET_DAY = 10;
const ids = Array.from({ length: PRODUCTS }, (_, id) => id);

const changesOf = (random, day) => {
  const usual = Array.from({ length: 210 }, () => ({ id: pickOne(random, PRODUCTS), listed: true }));
  const quiet = day === QUIET_DAY ? Array.from({ length: 500 }, () => ({ id: pickOne(random, PRODUCTS), listed: false })) : [];
  return [...usual, ...quiet];
};
export const WAYS = {
  all: () => ids,
  list: (_day, listed) => listed,
  both: (day, listed) => [...new Set([...listed, ...ids.filter((id) => id % 7 === day % 7)])],
};
export const play = (way) => {
  const random = seeded(5);
  const [theirs, ours, wrongSince] = [new Map(), new Map(), new Map()];
  let [calls, slowest] = [0, 0];
  for (let day = 0; day < DAYS; day += 1) {
    const changes = changesOf(random, day);
    changes.forEach(({ id }, i) => {
      theirs.set(id, `${day}-${i}`);
      if (!wrongSince.has(id)) wrongSince.set(id, day);
    });
    const listed = [...new Set(changes.filter((c) => c.listed).map((c) => c.id))];
    const asked = WAYS[way](day, listed);
    calls += asked.length;
    for (const id of asked.filter((one) => wrongSince.has(one))) {
      ours.set(id, theirs.get(id));
      slowest = Math.max(slowest, day - wrongSince.get(id));
      wrongSince.delete(id);
    }
  }
  return { perDay: Math.round(calls / DAYS), wrong: wrongSince.size, slowest };
};
