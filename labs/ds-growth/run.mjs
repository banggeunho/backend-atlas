import { createCase, createOrders, createProducts, createRandom } from './inputs.mjs';
import { dedupeByScan, dedupeBySet, distinctScanCount, matchByMap, matchByScan, matchBySort } from './match.mjs';

const PRODUCTS = 10_000;
const SEEDS = [1, 2, 3];
const print = (...cells) => console.log(cells.join('\t'));

const sizes = () => {
  print('시드', '주문', '훑기', 'Map', '정렬 뒤 병합', '(정렬)', '(병합)');
  for (const seed of SEEDS) {
    for (const count of [1_000, 10_000, 100_000]) {
      const { orders, products } = createCase(count, PRODUCTS, seed);
      const sorted = matchBySort(orders, products);
      print(seed, count, matchByScan(orders, products).count, matchByMap(orders, products).count, sorted.count, sorted.sortCount, sorted.mergeCount);
    }
  }
};

const doubling = () => {
  const forms = {
    '훑기': ({ orders, products }) => matchByScan(orders, products).count,
    'Map': ({ orders, products }) => matchByMap(orders, products).count,
    '정렬 뒤 병합': ({ orders, products }) => matchBySort(orders, products).count,
    'includes': ({ orders }) => dedupeByScan(orders.map((o) => o.no)).count,
    'Set': ({ orders }) => dedupeBySet(orders.map((o) => o.no)).count,
  };
  print('시드', '코드', 1_000, 2_000, 4_000, 8_000, '배율');
  for (const seed of SEEDS) {
    for (const [name, count] of Object.entries(forms)) {
      const counts = [1_000, 2_000, 4_000, 8_000].map((n) => count(createCase(n, n, seed)));
      print(seed, name, ...counts, counts.slice(1).map((c, i) => (c / counts[i]).toFixed(2)).join(' '));
    }
  }
};

const oneSide = () => {
  print('시드', '4천x4천', '8천x4천', '4천x8천', '8천x8천');
  for (const seed of SEEDS) {
    print(seed, ...[[4_000, 4_000], [8_000, 4_000], [4_000, 8_000], [8_000, 8_000]].map(([o, p]) => {
      const { orders, products } = createCase(o, p, seed);
      return matchByScan(orders, products).count;
    }));
  }
};

const positions = () => {
  const random = createRandom(1);
  const products = createProducts(PRODUCTS, random);
  const picks = {
    '앞의 10개에 몰림': () => products[Math.floor(random() * 10)].id,
    '고르게 나뉨': undefined,
    '맨 끝 상품': () => products.at(-1).id,
    '목록에 없음': () => PRODUCTS + 1,
  };
  for (const [name, pick] of Object.entries(picks)) {
    const { count } = matchByScan(createOrders(10_000, products, random, pick), products);
    print(name, count, count / 10_000);
  }
};

sizes();
doubling();
oneSide();
positions();
print('겹치지 않는 주문번호 10만 개를 includes로', distinctScanCount(100_000));
