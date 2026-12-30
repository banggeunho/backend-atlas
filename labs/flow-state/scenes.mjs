// 금액이 1인 주문 1,000건을 더하는 작업을 도중에 끄고 다시 켠다. 합계와 읽은 자리를 저장하는 방법마다 끝의 합계를 견준다.
import { n, seeded } from '../flow-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/07-state');
const COUNT = 1_000;
const EVERY = 100;
class Crash extends Error {}

const writers = {
  '자리만 저장': (disk, next) => [() => { disk.position = next.position; }],
  '합계 먼저, 자리는 나중': (disk, next) => [() => { disk.total = next.total; }, () => { disk.position = next.position; }],
  '자리 먼저, 합계는 나중': (disk, next) => [() => { disk.position = next.position; }, () => { disk.total = next.total; }],
};
const together = async () => (await book.evaluate('합계와 자리를 한 번에 저장하기', {}, ['save'])).save;
const runOnce = (disk, save, crashAt) => {
  let { total, position } = disk;
  while (position < COUNT) {
    total += 1;
    position += 1;
    if (position % EVERY === 0) save(disk, { total, position }, position === crashAt);
    if (position === crashAt + 50) throw new Crash();
  }
  return total;
};
const total = async (way) => {
  const disk = { total: 0, position: 0 };
  const file = { text: JSON.stringify(disk) };
  const save = await together();
  const store = way === '한 번에 저장' ? (target, next) => { save(file, next); Object.assign(target, JSON.parse(file.text)); }
    : (target, next, crash) => writers[way](target, next).forEach((write, index) => { if (crash && index === 1) throw new Crash(); write(); });
  try { runOnce(disk, store, 500); } catch (error) { if (!(error instanceof Crash)) throw error; }
  return runOnce(disk, store, Infinity);
};
export const T1 = async () => {
  const rows = [];
  for (const way of [...Object.keys(writers), '한 번에 저장']) rows.push([way, n(await total(way))]);
  return rows;
};
/** 날마다 방문자 2만 명이 오고 그 가운데 30%는 어제도 온 사람이다. 마지막으로 본 날부터 기한이 지나면 상태를 지운다 */
export const T2 = () => {
  const measure = (keep) => {
    const random = seeded(3);
    const state = new Map();
    const sizes = [];
    let [fresh, yesterday] = [0, []];
    for (let day = 1; day <= 30; day += 1) {
      const today = Array.from({ length: 20_000 }, () => (yesterday.length && random() < 0.3 ? yesterday[Math.floor(random() * yesterday.length)] : (fresh += 1)));
      today.forEach((visitor) => state.set(visitor, day));
      for (const [visitor, last] of state) if (day - last >= keep) state.delete(visitor);
      sizes.push(state.size);
      yesterday = today;
    }
    return [1, 7, 30].map((day) => `${Math.round(sizes[day - 1] / 1000)}천 개`);
  };
  return [['없음', ...measure(Infinity)], ['7일', ...measure(7)], ['하루', ...measure(1)]];
};
