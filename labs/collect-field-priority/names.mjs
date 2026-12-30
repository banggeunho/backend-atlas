// 날마다 섞인 순서로 수집하며 화면의 이름이 몇 번 바뀌는지 센다.
import { pickOne, seeded } from '../collect-common/random.mjs';

const SOURCES = ['ga', 'na', 'da'];
export const play = (choose, { count = 1000, days = 30, changesPerDay = 3 } = {}) => {
  const random = seeded(10);
  const items = Array.from({ length: count }, (_, id) => ({ names: Object.fromEntries(SOURCES.map((source) => [source, `${source}-${id}`])), shown: { last: null, rank: null } }));
  const moved = { last: 0, rank: 0 };
  const show = (item, way, name, day) => {
    if (day > 0 && item.shown[way] !== name) moved[way] += 1;
    item.shown[way] = name;
  };
  for (let day = 0; day <= days; day += 1) {
    for (let i = 0; day > 0 && i < changesPerDay; i += 1) items[pickOne(random, count)].names[SOURCES[pickOne(random, 3)]] += '+';
    for (const item of items) {
      const last = SOURCES[pickOne(random, 3)];
      show(item, 'last', item.names[last], day);
      show(item, 'rank', choose('name', SOURCES.map((source) => ({ source, value: item.names[source] }))).value, day);
    }
  }
  return moved;
};
