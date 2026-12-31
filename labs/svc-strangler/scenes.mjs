// 큰 서버 앞에 갈림길을 두고 정산 조회를 새 서비스로 옮긴다.
import { createHash } from 'node:crypto';
import { arrivals, pickOne, seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('service-evolution/10-strangler');
export const { bucket, goesNew } = await book.evaluate('가게 번호로 갈림길 정하기', { createHash }, ['bucket', 'goesNew']).catch(() => ({}));
const comma = (n) => n.toLocaleString('en-US');

// 가게 1,000곳이 정산 화면을 열 번씩 새로 고친다. 새 서비스는 끝수를 다르게 자른다
const SHOPS = 1000;
export const flips = (choose) => {
  const random = seeded(3);
  let changed = 0;
  let toNew = 0;
  for (let shop = 1; shop <= SHOPS; shop += 1) {
    const seen = Array.from({ length: 10 }, () => choose(shop, random));
    toNew += seen.filter(Boolean).length;
    if (new Set(seen).size > 1) changed += 1;
  }
  return { share: toNew / SHOPS / 10, changed };
};
export const T1 = () => [
  ['요청마다 주사위, 10%', (_, random) => random() < 0.1],
  ['요청마다 주사위, 50%', (_, random) => random() < 0.5],
  ['가게 번호로, 10%', (shop) => goesNew(shop, 10)],
  ['가게 번호로, 50%', (shop) => goesNew(shop, 50)],
].map(([name, choose]) => { const { share, changed } = flips(choose); return [name, `${(share * 100).toFixed(1)}%`, `${comma(changed)}곳`]; });

// 하루 동안 새 서비스로 쓰기를 넘긴 뒤 되돌린다. 그사이 쓴 것이 옛 DB에 있는가
export const rollback = ({ percent, copyBack, hours }) => {
  const random = seeded(5);
  const oldDb = new Set();
  const newDb = new Set();
  let id = 0;
  for (const _ of arrivals(random, 200, hours)) {
    id += 1;
    const shop = 1 + pickOne(random, SHOPS);
    if (!goesNew(shop, percent)) { oldDb.add(id); continue; }
    newDb.add(id);
    if (copyBack) oldDb.add(id);
  }
  return { written: id, lost: [...newDb].filter((one) => !oldDb.has(one)).length };
};
export const T2 = () => [
  ['읽기만 옮김', { percent: 0, hours: 24 }],
  ['쓰기 10%를 옮기고 한 시간 뒤', { percent: 10, hours: 1 }],
  ['쓰기 10%를 옮기고 하루 뒤', { percent: 10, hours: 24 }],
  ['쓰기 전부를 옮기고 하루 뒤', { percent: 100, hours: 24 }],
  ['전부를 옮기고, 옛 DB에도 거꾸로 적음', { percent: 100, hours: 24, copyBack: true }],
].map(([name, plan]) => { const { lost } = rollback(plan); return [name, lost ? `${comma(lost)}건` : '없음']; });
