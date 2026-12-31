// 본문의 어림 계산. 앞 장의 값은 그 장의 실습 코드에서 가져온다.
import { crc32 } from 'node:zlib';
import { bitsFor, falseRate, hashCount } from '../ds-bloom-filter/theory.mjs';
import { REGISTERS, standardError } from '../ds-approximate-counting/hll.mjs';
import { hllStored, hllCeiling, denseStored, denseFrom, steepest, BASE } from './hll-size.mjs';
import { sortedSetBytes, keyOverhead, numberSetBytes, NUMBER } from './redis-size.mjs';

export const MIB = 2 ** 20;
export const GIB = 2 ** 30;
export const NEED = {
  products: 1_000_000,
  views: 50_000_000,
  visitors: 3_000_000,
  pairs: 40_000_000,
  idBytes: 36,
  duplicate: 0.001,
  servers: 4,
  roomPerServer: 512 * MIB,
  daysKept: 2,
};
export const LIMIT = 400 * MIB;
const SKEW = 0.9; // 3장의 인기 모형
const PRODUCT_ID = 7;
const KEY_NAME = 21; // visitors:1227:1000000

const sum = (list) => list.reduce((a, b) => a + b, 0);
const ranks = (count) => Array.from({ length: count }, (_, i) => i + 1);

export const skewed = (total, kinds) => {
  const weights = ranks(kinds).map((rank) => rank ** -SKEW);
  const all = sum(weights);
  return weights.map((weight) => (total * weight) / all);
};
export const even = (total, kinds) => ranks(kinds).map(() => total / kinds);

export const rawIds = NEED.pairs * NEED.idBytes;
export const allVisitorIds = NEED.visitors * NEED.idBytes;
export const rankingBytes = (kinds = NEED.products, servers = NEED.servers) =>
  servers * sortedSetBytes(kinds / servers, PRODUCT_ID);
export const keysBytes = (products = NEED.products, servers = NEED.servers) =>
  servers * keyOverhead(products / servers, KEY_NAME);

const sizes = (visitors, sizeOf) => sum(visitors.map(sizeOf));
const daily = skewed(NEED.pairs, NEED.products);
export const visitorBytes = {
  ids: rawIds,
  wideNumbers: sizes(daily, (visitors) => numberSetBytes(visitors, NUMBER.wide)),
  smallNumbers: sizes(daily, (visitors) => numberSetBytes(visitors, NUMBER.small)),
  hll: sizes(daily, hllStored),
  hllEven: sizes(even(NEED.pairs, NEED.products), hllStored),
  hllCeiling: hllCeiling(NEED.products, NEED.pairs),
  allDense: NEED.products * denseStored,
};
export const denseProducts = daily.filter((visitors) => visitors >= denseFrom).length;
export const smallProducts = daily.filter((visitors) => visitors <= 512).length;

export const perServer = (bytes, servers = NEED.servers, days = NEED.daysKept) => (bytes * days) / servers;
export const dayBytes = (visitors = visitorBytes.hll) => rankingBytes() + keysBytes() + visitors;

// 한도에서 짝과 상관없는 몫을 빼고, 남은 것을 한 명의 가장 큰 몫으로 나눈다
export const pairLimit = (room) => {
  const dayRoom = (room * NEED.servers) / NEED.daysKept;
  const left = dayRoom - rankingBytes() - keysBytes() - NEED.products * BASE;
  return { dayRoom, left, pairs: left / steepest };
};
const ceilingDay = (products) => rankingBytes(products) + keysBytes(products) + hllCeiling(products, NEED.pairs);
export const productsThatFit = (room) =>
  ranks(100).map((n) => n * 50_000).filter((products) => perServer(ceilingDay(products)) <= room).at(-1);

// 다섯 대가 된 첫날, 옛 서버에는 네 대로 나눈 어제와 다섯 대로 나눈 오늘이 함께 있다
const dayOn = (servers) =>
  (rankingBytes(NEED.products, servers) + keysBytes(NEED.products, servers) + visitorBytes.hll) / servers;
export const growth = { firstDay: dayOn(4) + dayOn(5), after: 2 * dayOn(5) };

// 어느 서버가 상품을 맡는지에 따라 한 대가 쓰는 하루 치. 상품 번호는 1부터, 인기 순위는 번호와 상관없이 섞는다.
export const byRemainder = (id, servers = NEED.servers) => id % servers;
export const byHash = (id, servers = NEED.servers) => crc32(String(id)) % servers;
const serverBytes = (held) => sortedSetBytes(held.length, PRODUCT_ID) + keyOverhead(held.length, KEY_NAME) + sizes(held, hllStored);
export const busiest = (products, place) => {
  const servers = Array.from({ length: NEED.servers }, () => []);
  products.forEach(({ id, visitors }) => servers[place(id)].push(visitors));
  return Math.max(...servers.filter((held) => held.length).map(serverBytes)) * NEED.daysKept;
};
const STRIDE = 7_919; // 1,000,000과 서로소라 인기 순위를 빠짐없이 섞는다
const mixed = (visitors) => visitors.map((_, i) => visitors[(i * STRIDE) % visitors.length]);
export const numbered = (visitors, step) => mixed(visitors).map((count, i) => ({ id: (i + 1) * step, visitors: count }));
// 한 명의 몫이 가장 비싼 분포: 막 12KB로 바뀐 상품에 짝을 모두 몰고 나머지는 비운다
export const costly = () => {
  const crowded = Math.floor(NEED.pairs / denseFrom);
  return ranks(NEED.products).map((rank) => (rank <= crowded ? denseFrom : 0.001));
};
// 나머지가 같은 상품 2만 개에 1,800명씩 온 날
export const crowdedOnOne = () =>
  ranks(NEED.products).map((id) => ({ id, visitors: id % 4 === 0 && id <= 80_000 ? 1_800 : 4_000_000 / 980_000 }));

// 하루 동안 필터가 차는 만큼 틀릴 확률이 오른다. 새 이벤트마다의 확률을 하루에 걸쳐 평균 낸다.
const STEPS = 10_000;
export const bloomLoss = (rate) => {
  const bits = bitsFor(NEED.views, rate);
  const k = hashCount(rate);
  const at = (step) => falseRate(bits, k, (NEED.views * (step + 0.5)) / STEPS);
  return { bytes: bits / 8, average: sum(ranks(STEPS).map((n) => at(n - 1))) / STEPS, last: at(STEPS) };
};

const viewsByRank = skewed(NEED.views, NEED.products);
export const viewsAt = (rank) => viewsByRank[rank - 1];
export const gapAfter = (rank) => viewsAt(rank) - viewsAt(rank + 1);
export const hllError = standardError(REGISTERS);

// 검색어: 종류와 검색 횟수를 상품과 따로 정한다
export const SEARCH = { kinds: 50_000_000, searches: 500_000_000 };
// 5,000만 개를 다 더하는 대신, 앞의 1만 개만 더하고 나머지는 적분으로 구한다
const HEAD = 10_000;
const area = (rank) => rank ** (1 - SKEW) / (1 - SKEW);
const weightSum = (kinds) =>
  sum(ranks(HEAD).map((rank) => rank ** -SKEW)) + area(kinds + 0.5) - area(HEAD + 0.5);
export const searchShare = (rank) => rank ** -SKEW / weightSum(SEARCH.kinds);
// Count-Min Sketch의 이론식: 넘치게 세는 양이 전체의 error 이하일 확률이 1 - miss
export const countMinBytes = (error, miss) =>
  Math.ceil(Math.E / error) * Math.ceil(Math.log(1 / miss)) * 4;

if (process.argv[1] === import.meta.filename) {
  const mib = (bytes) => (bytes / MIB).toFixed(1);
  console.log('순위', mib(rankingBytes()), '키', mib(keysBytes()), '전체 방문자 ID', mib(allVisitorIds));
  Object.entries(visitorBytes).forEach(([name, bytes]) =>
    console.log(name, mib(bytes), mib(dayBytes(bytes)), mib(perServer(dayBytes(bytes))), '오늘만', mib(perServer(dayBytes(bytes), 4, 1))));
  [512, 400].forEach((room) => { const x = pairLimit(room * MIB); console.log(room, mib(x.dayRoom), mib(x.left), x.pairs, productsThatFit(room * MIB)); });
  console.log({ BASE, steepest, denseFrom }, '다섯 대', mib(growth.firstDay), mib(growth.after));
  const shapes = { 인기: numbered(daily, 1), 비싼: numbered(costly(), 1), 짝수인기: numbered(daily, 2), 짝수비싼: numbered(costly(), 2), 몰림: crowdedOnOne() };
  Object.entries(shapes).forEach(([name, products]) => console.log(name, mib(busiest(products, byRemainder)), mib(busiest(products, byHash))));
  const share = searchShare(100);
  console.log('검색어', share, mib(countMinBytes(share * 0.01, 0.01)), (rankingBytes(SEARCH.kinds) / GIB).toFixed(2), '상품', mib(countMinBytes((viewsAt(100) / NEED.views) * 0.01, 0.01)));
}
