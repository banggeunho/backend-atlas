import assert from 'node:assert/strict';
import { test } from 'node:test';
import { animation, buildRows, buildRowsSlow, cellsOf, codeOf, countWork, diagramOf, experiments, matches, practice, text } from './chapter.mjs';
import { createCase, createOrders, createProducts, createRandom } from './inputs.mjs';
import { dedupeByScan, dedupeBySet, distinctScanCount, matchByMap, matchByScan, matchBySort, merge } from './match.mjs';

const toProducts = (ids) => ids.map((id) => ({ id, name: `상품 ${id}` }));
const toOrders = (ids) => ids.map((productId, i) => ({ no: `O-${i + 1}`, productId }));
const byNo = (rows) => [...rows].sort((a, b) => a.no.localeCompare(b.no));
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
const says = (phrase, from = text) => assert.ok(from.includes(phrase), `원고에 없음: ${phrase}`);
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual}이 ${expected}±${tolerance} 밖`);

// 본문의 상품 1~4는 A~D다.
const SMALL = { products: toProducts([1, 2, 3, 4]), orders: toOrders([3, 1, 4, 3, 2]) };

test('손으로 센 예: 훑기 13번, Map 9번', () => {
  const each = SMALL.orders.map((order) => matchByScan([order], SMALL.products).count);
  assert.deepEqual(each, [3, 1, 4, 3, 2]);
  assert.equal(matchByScan(SMALL.orders, SMALL.products).count, 13);
  assert.equal(matchByMap(SMALL.orders, SMALL.products).count, 9);
  assert.deepEqual(animation.states.map(({ events }) => events.at(-1).label), ['모두 13번', '모두 9번', '모두 10번']);
  const bands = animation.states[2].events.filter((event) => event.type === 'band');
  assert.deepEqual(bands.map((band) => Number(band.label.match(/(\d+)번/)[1])), [0, 1, 2, 3, 4]);
});

test('손으로 센 예: 정렬한 두 줄은 8번 견줘 맞춘다', () => {
  const sorted = [...SMALL.orders].sort((a, b) => a.productId - b.productId);
  const { steps, count } = merge(sorted, SMALL.products);
  assert.equal(count, 8);
  assert.deepEqual(steps, [[1, 1], [2, 1], [2, 2], [3, 2], [3, 3], [3, 3], [4, 3], [4, 4]]);
  const written = cellsOf('정렬한 두 줄은 어떤 순서로 맞춰질까?').map(([, order, product]) => [order, product]);
  assert.deepEqual(written, steps.map((step) => step.map((id) => 'ABCD'[id - 1])));
});

test('주문마다 다른 상품을 하나씩 찾으면 4개 10번, 8개 36번, 16개 136번', () => {
  const count = (n) => {
    const ids = Array.from({ length: n }, (_, i) => i + 1);
    return matchByScan(toOrders(ids), toProducts(ids)).count;
  };
  assert.deepEqual([4, 8, 16].map(count), [10, 36, 136]);
  says('1+2+3+4로 10번');
  says('둘 다 여덟이면 36번, 열여섯이면 136번');
});

test('세 방법은 같은 결과를 낸다. 목록에 없는 상품도 같다', () => {
  for (const seed of [1, 2, 3]) {
    const { orders, products } = createCase(500, 100, seed);
    const withMissing = [...orders, { no: 'O-9998', productId: 0 }, { no: 'O-9999', productId: 101 }];
    const expected = byNo(matchByScan(withMissing, products).rows);
    assert.deepEqual(byNo(matchByMap(withMissing, products).rows), expected);
    assert.deepEqual(byNo(matchBySort(withMissing, products).rows), expected);
  }
});

test('상품 1만 개: 훑기는 주문에 비례하고 Map은 주문과 상품의 합이다', () => {
  for (const count of [1_000, 10_000]) {
    const { orders, products } = createCase(count, 10_000);
    near(matchByScan(orders, products).count / (count * 5_000.5), 1, 0.05);
    assert.equal(matchByMap(orders, products).count, count + 10_000);
  }
});

test('양쪽을 두 배로 늘리면 훑기 4배, Map 2배, 정렬 뒤 병합은 2배 조금 넘게 는다', () => {
  const small = createCase(4_000, 4_000);
  const large = createCase(8_000, 8_000);
  const ratio = (match) => match(large.orders, large.products).count / match(small.orders, small.products).count;
  near(ratio(matchByScan), 4, 0.15);
  assert.equal(ratio(matchByMap), 2);
  near(ratio(matchBySort), 2.15, 0.05);
});

test('한쪽만 두 배로 늘리면 훑기는 2배쯤 는다', () => {
  const count = (o, p) => matchByScan(...Object.values(createCase(o, p)).reverse()).count;
  near(count(8_000, 4_000) / count(4_000, 4_000), 2, 0.1);
  near(count(4_000, 8_000) / count(4_000, 4_000), 2, 0.1);
});

test('겹치지 않는 번호를 includes로 거르면 n(n-1)/2번, Set은 2n번', () => {
  const numbers = (n) => Array.from({ length: n }, (_, i) => `O-${i}`);
  for (const n of [5, 1_000, 2_000]) {
    assert.equal(dedupeByScan(numbers(n)).count, distinctScanCount(n));
    assert.equal(dedupeBySet(numbers(n)).count, 2 * n);
  }
  assert.equal(distinctScanCount(5), 10);
  assert.equal(distinctScanCount(100_000), 4_999_950_000);
});

test('찾는 상품의 자리에 따라 주문 하나의 비교가 5.5번에서 1만 번까지 달라진다', () => {
  const random = createRandom(1);
  const products = createProducts(10_000, random);
  const average = (pick) => matchByScan(createOrders(1_000, products, random, pick), products).count / 1_000;
  near(average((i) => products[i % 10].id), 5.5, 0);
  assert.equal(average(() => products.at(-1).id), 10_000);
  assert.equal(average(() => 10_001), 10_000);
  const { rows } = diagramOf('상품 1만 개에서 하나를 찾을 때 몇 번 비교할까?');
  assert.deepEqual(rows.map((row) => row.value), [5.5, 5_000, 10_000]);
});

test('상품 1만 개에서 횟수로는 세 번째 조회부터 Map이 적다', () => {
  const scan = (lookups) => lookups * 5_000.5;
  const map = (lookups) => 10_000 + lookups;
  assert.ok(scan(2) < map(2));
  assert.ok(scan(3) > map(3));
  says('**세 번째부터** `Map`이 적습니다');
});

test('증가 모양의 막대: n, n log2 n, n의 제곱', () => {
  const { states } = diagramOf('입력이 커지면 세 모양은 얼마나 벌어질까?');
  const written = states.map((state) => state.rows.map((row) => row.value));
  assert.deepEqual(written, [10, 100, 1_000].map((n) => [n, Math.round(n * Math.log2(n)), n ** 2]));
  for (const row of states.flatMap((state) => state.rows)) assert.ok(matches(row.display, row.value), row.display);
});

// 두 묶음씩 합친다. 한쪽이 비면 나머지는 비교하지 않고 붙인다.
const mergePair = (left, right) => {
  const merged = [];
  let count = 0;
  const [a, b] = [[...left], [...right]];
  while (a.length && b.length) {
    count += 1;
    merged.push(a[0] <= b[0] ? a.shift() : b.shift());
  }
  return { merged: [...merged, ...a, ...b], count };
};

const mergeRound = (groups) => {
  const pairs = Array.from({ length: groups.length / 2 }, (_, i) => mergePair(groups[2 * i], groups[2 * i + 1]));
  return { groups: pairs.map((pair) => pair.merged), count: sum(pairs.map((pair) => pair.count)) };
};

test('정렬 표: 여덟 개는 세 바퀴이고 바퀴마다 여덟 번을 넘지 않는다', () => {
  const [first, ...rounds] = cellsOf('여덟 개를 정렬하면 몇 번이나 훑을까?');
  const toGroups = (cell) => cell.split(' | ').map((group) => group.split(' ').map(Number));
  let groups = toGroups(first[1]);
  for (const [, order, compares] of rounds) {
    const next = mergeRound(groups);
    groups = next.groups;
    assert.deepEqual(toGroups(order), groups);
    assert.equal(compares, `${next.count}번`);
    assert.ok(next.count <= 8);
  }
  assert.equal(rounds.length, Math.log2(8));
  assert.equal(groups.length, 1);
  assert.equal(Math.ceil(Math.log2(1_000)), 10);
});

test('펼쳐서 하나씩 붙이면 복사하는 칸이 n(n-1)/2개다', () => {
  let copied = 0;
  Array.from({ length: 1_000 }).reduce((list, _, i) => {
    copied += list.length;
    return [...list, i];
  }, []);
  assert.equal(copied, 499_500);
  says('더한 499,500개');
});

test('본문의 두 코드는 같은 줄을 만들고, 겹친 주문은 처음 것만 남긴다', () => {
  const { orders, products } = createCase(300, 50);
  const again = [...orders, ...orders.slice(0, 40), { no: 'O-9999', productId: 51 }];
  const rows = buildRows(again, products);
  assert.deepEqual(rows, buildRowsSlow(again, products));
  assert.equal(rows.length, 301);
});

test('본문의 세는 함수: 겹친 번호는 찾은 자리까지, 없으면 배열 길이만큼 센다', () => {
  const { orders, products } = createCase(300, 50);
  const numbers = [...orders, ...orders.slice(0, 40)].map((order) => order.no);
  const work = countWork([...orders, ...orders.slice(0, 40)], products);
  assert.equal(work.find, matchByScan(orders, products).count);
  assert.equal(work.includes, dedupeByScan(numbers).count);
  const test = createCase(1_000, 100);
  const small = countWork(test.orders, test.products);
  assert.equal(small.includes, 499_500);
  near(small.find / 50_500, 1, 0.05);
  says('`includes`는 499,500입니다');
});

test('상품 번호가 겹치면 find는 앞의 것, Map은 뒤의 것을 고른다', () => {
  const products = [{ id: 1, name: '앞' }, { id: 1, name: '뒤' }];
  const orders = toOrders([1]);
  assert.equal(buildRowsSlow(orders, products)[0].name, '앞');
  assert.equal(buildRows(orders, products)[0].name, '뒤');
});

test('테스트의 일은 55만 번, 운영은 55억 번, 고친 뒤에는 31만 번이다', () => {
  const work = (orders, products) => [orders * ((products + 1) / 2), distinctScanCount(orders)];
  const [, find, includes, total] = cellsOf('테스트와 운영에서 일은 얼마나 달랐을까?');
  [work(1_000, 100), work(100_000, 10_000)].forEach(([byFind, byIncludes], i) => {
    assert.ok(matches(find[i + 1], byFind), find[i + 1]);
    assert.ok(matches(includes[i + 1], byIncludes), includes[i + 1]);
    assert.ok(matches(total[i + 1], byFind + byIncludes), total[i + 1]);
  });
  assert.equal(sum(work(100_000, 10_000)) / 1e9, 5.5);
  assert.equal(sum(work(100_000, 10_000)) / sum(work(1_000, 100)), 10_000);
  const { orders, products } = createCase(100_000, 10_000);
  const dedupe = dedupeBySet(orders.map((order) => order.no)).count;
  assert.equal(dedupe, 200_000);
  assert.equal(matchByMap(orders, products).count, 110_000);
  assert.equal(dedupe + 110_000, 310_000);
  for (const phrase of ['운영은 5.5초', '50억 번이 20만 번', '5억 번이 11만 번', '**31만 번**', '일은 **1만 배**']) says(phrase);
});

test('Set은 실제로 부른 has와 add만 센다', () => {
  let calls = 0;
  class CountingSet extends Set {
    has(value) { calls += 1; return super.has(value); }
    add(value) { calls += 1; return super.add(value); }
  }
  const { unique, count } = dedupeBySet(['A', 'A', 'B', 'A'], new CountingSet());
  assert.deepEqual(unique, ['A', 'B']);
  assert.equal(count, 6);
  assert.equal(count, calls);
});

test('실험 1의 표: 시드 1에서 다시 센 값과 배율이 같다', () => {
  const sizes = { 주문: [8_000, 4_000], 상품: [4_000, 8_000], '둘 다': [8_000, 8_000] };
  const numbersOf = ({ orders }) => orders.map((order) => order.no);
  const count = {
    find: ({ orders, products }) => matchByScan(orders, products).count,
    includes: (input) => dedupeByScan(numbersOf(input)).count,
    '정렬 뒤 병합': ({ orders, products }) => matchBySort(orders, products).count,
    Map: ({ orders, products }) => matchByMap(orders, products).count,
    Set: (input) => dedupeBySet(numbersOf(input)).count,
  };
  assert.equal(experiments[0].length, 7);
  for (const [code, grown, before, after, ratio] of experiments[0]) {
    const small = count[code](createCase(4_000, 4_000));
    const large = count[code](createCase(...sizes[grown]));
    assert.ok(matches(before, small), `${code} ${before} ${small}`);
    assert.ok(matches(after, large), `${code} ${after} ${large}`);
    assert.equal(ratio, (large / small).toFixed(1));
  }
});

test('실험 2의 표: 상품 1만 개에서 세 방법의 횟수', () => {
  const twoDigits = (n) => Number(n.toPrecision(2));
  assert.equal(experiments[1].length, 3);
  [1_000, 10_000, 100_000].forEach((n, i) => {
    const { orders, products } = createCase(n, 10_000);
    const [size, scan, map, sorted] = experiments[1][i];
    const bySort = matchBySort(orders, products);
    assert.ok(matches(size, n), size);
    assert.ok(matches(scan, twoDigits(matchByScan(orders, products).count)), scan);
    assert.ok(matches(map, matchByMap(orders, products).count), map);
    assert.ok(matches(sorted, bySort.count), `${sorted} ${bySort.count}`);
    if (n < 100_000) return;
    assert.ok(matches('164.9만', bySort.sortCount));
    assert.ok(matches('11만', bySort.mergeCount));
  });
  says('175.9만 번 가운데 164.9만 번은 정렬이고 맞추는 일은 11만 번');
});

test('어중간한 배율: 건마다 1,000번과 제곱이 섞이면 3배에서 3.6배로 간다', () => {
  const work = (n) => 1_000 * n + n ** 2;
  assert.equal(work(2_000) / work(1_000), 3);
  assert.equal((work(8_000) / work(4_000)).toFixed(1), '3.6');
  says('1천에서 2천은 3배, 4천에서 8천은 3.6배');
});

test('상품이 뒤에 붙고 앞의 상품만 찾으면 상품이 두 배여도 횟수는 그대로다', () => {
  const ids = Array.from({ length: 200 }, (_, i) => i + 1);
  const orders = toOrders(ids.slice(0, 100));
  const [small, large] = [100, 200].map((n) => matchByScan(orders, toProducts(ids.slice(0, n))).count);
  assert.equal(small, large);
});

test('Map을 반복문 안에 두면 넣기만 10억 번이다', () => {
  assert.equal(100_000 * 10_000, 1_000_000_000);
  says('넣기만 10억 번');
});

test('연습 문제의 횟수: 5만 건과 2만 개는 훑기 5억, Map 7만', () => {
  assert.ok(matches('5억', 50_000 * 10_000.5));
  assert.equal(50_000 + 20_000, 70_000);
  says('평균 1만 번 비교해 5억 번쯤', practice);
  says('모두 7만 번쯤', practice);
});

const runGrowthTest = (build) => {
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  const ordersOf = (n) => range(n).map((id) => ({ no: `O-${id}`, productId: id }));
  const registered = [];
  const register = (name, body) => registered.push(body);
  new Function('test', 'assert', 'buildRows', 'range', 'ordersOf', codeOf('두 배로 늘려 배율을 확인하는 테스트'))(register, assert, build, range, ordersOf);
  assert.equal(registered.length, 1);
  registered[0]();
};

const buildRowsMapOnly = (orders, products) => {
  const byId = new Map(products.map((product) => [product.id, product]));
  const seen = [];
  return orders.filter(({ no }) => !seen.includes(no) && seen.push(no)).map((order) => ({ no: order.no, name: byId.get(order.productId)?.name }));
};

test('본문의 배율 테스트는 고친 코드만 통과시키고, 실패해도 includes를 되돌린다', () => {
  const original = Array.prototype.includes;
  const boom = () => { throw new TypeError('멈춤'); };
  runGrowthTest(buildRows);
  assert.throws(() => runGrowthTest(buildRowsSlow), assert.AssertionError);
  assert.throws(() => runGrowthTest(buildRowsMapOnly), assert.AssertionError);
  assert.throws(() => runGrowthTest(boom), TypeError);
  assert.equal(Array.prototype.includes, original);
});

test('이어 붙은 8바이트 숫자 1천 개는 64바이트 묶음 125개다', () => {
  assert.equal((1_000 * 8) / 64, 125);
  assert.equal(cellsOf('값 1천 개를 훑으면 메모리에서 몇 묶음을 가져올까?')[1][1], '125묶음');
});
