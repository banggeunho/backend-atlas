import test from 'node:test';
import assert from 'node:assert/strict';
import { createHll, addHash, estimate, standardError, REGISTERS } from '../ds-approximate-counting/hll.mjs';
import { createRandom } from '../ds-approximate-counting/random.mjs';
import { mergeTops, exactTop, sales, ROUTES } from '../ds-top-k/merge.mjs';
import { byModulo, byRing, movedShare } from '../ds-consistent-hashing/placement.mjs';
import { allocated, sortedSetBytes, numberSetBytes, NUMBER } from './redis-size.mjs';
import { sparseBytes, hllStored, hllCeiling, denseFrom, denseStored, steepest, BASE, SPARSE_MAX } from './hll-size.mjs';
import {
  NEED, LIMIT, MIB, GIB, SEARCH, rawIds, allVisitorIds, rankingBytes, keysBytes, visitorBytes, denseProducts, smallProducts,
  dayBytes, perServer, pairLimit, productsThatFit, growth, byRemainder, byHash, busiest, numbered, costly, crowdedOnOne,
  bloomLoss, viewsAt, gapAfter, hllError, countMinBytes, searchShare, skewed, even,
} from './plan.mjs';
import {
  chapter, partText, textOfChapter, sectionText, codeOf, cardText, figureText, figureOf, cellsOf, experimentRows,
} from './chapter.mjs';

const comma = (value) => Math.round(value).toLocaleString('en-US');
const mib = (bytes) => `${comma(bytes / MIB)}MiB`;
const gib = (bytes, digits = 1) => `${(bytes / GIB).toFixed(digits)}GiB`;
const percent = (share, digits = 0) => `${(share * 100).toFixed(digits)}%`;
const man = (count) => `${comma(count / 10_000)}만`;
const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected} ± ${tolerance}`);
const says = (text, ...phrases) => phrases.forEach((phrase) => assert.ok(text.includes(phrase), `원고에 없음: ${phrase}`));

const daily = skewed(NEED.pairs, NEED.products);
const server = (name, days) => mib(perServer(dayBytes(visitorBytes[name]), NEED.servers, days));
const DRAFT = '초안은 방문자에서 막힙니다';
const RANKING = '순위는 정확히 셉니다';
const VISITORS = '방문자는 요약만 남깁니다';
const AGAIN = '다시 온 이벤트는 그냥 둡니다';
const SPLIT = '네 서버에 나누고 합칩니다';
const CHANGE = '조건이 바뀌면 답도 바뀝니다';
const STEPS = '자기 서비스에서 정하는 순서';

// 9장은 요약과 Count-Min, 8장은 필터, 5장은 순위, 3장은 인기 모형, 10장은 서버 늘리기다.
const CHAPTERS = {
  '세 숫자를 요구로 바꿉니다': [9], [DRAFT]: [5], [RANKING]: [5, 9, 3], [VISITORS]: [9, 3], [AGAIN]: [8, 8],
  [SPLIT]: [5, 5, 9], [CHANGE]: [10, 10], [STEPS]: [],
};

test('기댄 앞 장의 값이 지금 원고에도 있다', () => {
  says(textOfChapter('03-cache-eviction'), '0.9');
  says(textOfChapter('05-top-k'), '100개씩만 보내도 상품과 판매량이 모두 맞았습니다', '0부터 다시', '점수가 같은 상품까지', '이름의 사전 순서를 쓰고, REV로 읽으면 그 반대');
  says(textOfChapter('08-bloom-filter'), '9.59');
  says(textOfChapter('09-approximate-counting'), '16,384개', '12KB', '0.81%', '267바이트', '360KB', '2.4%를 넘는 일은 천 번에 세 번쯤', '정규분포에 가깝다고 보면');
  says(textOfChapter('10-consistent-hashing'), '80%', '20%', '슬롯');
});

test('조건 표와 상황에 적은 값은 계산에 쓴 값과 같다', () => {
  const table = codeOf('계산에 쓸 값 (가상의 조건)').replace(/ +/g, ' ');
  const room = mib(NEED.roomPerServer);
  says(table, `상품 ${man(NEED.products)} 개`, `조회 이벤트 하루 ${man(NEED.views)} 건`, `전체 방문자 하루 ${man(NEED.visitors)} 명`);
  says(table, `짝 하루 ${man(NEED.pairs)} 개`, `손님 ID ${NEED.idBytes}바이트`, `다시 오는 이벤트 ${percent(NEED.duplicate, 1)}`);
  says(table, `남은 메모리 ${room} × ${NEED.servers}대`, `쓸 한도 ${mib(LIMIT)} × ${NEED.servers}대`);
  assert.deepEqual(chapter.situation.facts.map((fact) => fact.value),
    [`${man(NEED.products)} 개`, `하루 ${man(NEED.views)} 건`, `하루 ${man(NEED.visitors)} 명`, `${room}씩 네 대`]);
  says(partText('situation'), `메모리가 ${room}씩 남아 있어, 모두 더하면 ${NEED.roomPerServer * NEED.servers / GIB}GiB`);
  says(chapter.title, '2GiB');
  says(sectionText('세 숫자를 요구로 바꿉니다'), `한도를 ${mib(LIMIT)}로 낮춘`);
  assert.deepEqual(cellsOf(figureOf('화면마다 얼마나 틀려도 될까?').rows),
    { '많이 본 상품 100개': ['1분', '조회 수의 1%'], '전체 방문자': ['1분', '2~3%'], '상품마다의 방문자': ['1분', '2~3%'] });
  says(partText('concepts'), '커도 12KB쯤', '조회 1,000건에 한 건');
});

// Redis 소스 hyperloglog.c의 주석에 있는 표. 헤더 16바이트는 빠져 있다.
const REDIS_TABLE = [[100, 267], [500, 1033], [1000, 1882], [2000, 3480], [5000, 7138], [10_000, 10_591]];
test('작은 요약의 크기 식은 Redis 소스의 표와 맞는다', () =>
  REDIS_TABLE.forEach(([visitors, bytes]) => near((sparseBytes(visitors) - 16) / bytes, 1, 0.01)));

test('같은 값은 네 칸까지, 빈칸은 64칸까지 한 바이트로 센 실제 칸과도 맞는다', () => {
  const random = createRandom(12);
  const hll = createHll();
  for (let i = 0; i < 1000; i += 1) addHash(hll, Math.floor(random() * 2 ** 32), Math.floor(random() * 2 ** 32));
  const runs = [...hll].reduce((list, value) => {
    if (list.at(-1)?.value !== value) list.push({ value, length: 0 });
    list.at(-1).length += 1;
    return list;
  }, []);
  const bytes = runs.reduce((sum, { value, length }) => sum + (value ? Math.ceil(length / 4) : length > 64 ? 2 : 1), 0);
  near((sparseBytes(1000) - 16) / bytes, 1, 0.03);
  near(estimate(hll) / 1000, 1, 0.03);
});

// size-classes.sh로 Redis 8.4.10에서 잰 값: 원소 2,000개짜리 키 하나가 늘린 used_memory.
// few는 40명짜리 요약의 MEMORY USAGE다.
const MEASURED = { wide: 77_047, small: 60_147, rank: 189_289, many: 14_233, few: 246 };
test('크기 식은 Redis에서 잰 값과 5% 안에서 맞는다', () => {
  const REST = 100; // 키 이름, 값의 머리, 자료구조의 머리, 키 표의 몫
  const model = {
    wide: numberSetBytes(2000, NUMBER.wide), small: numberSetBytes(2000, NUMBER.small),
    rank: sortedSetBytes(2000, 7), many: hllStored(2000),
  };
  Object.entries(model).forEach(([key, bytes]) => near((bytes + REST) / MEASURED[key], 1, 0.05));
  near(hllStored(40) + 16 + 16 + 24, MEASURED.few, 8);
});

test('jemalloc의 할당 단위', () =>
  assert.deepEqual([9, 24, 40, 65, 129, 12_310].map(allocated), [16, 24, 40, 80, 160, 14_336]));

test('넉넉히 센 요약의 크기는 어떤 방문자 수에서도 식의 크기보다 작지 않다', () => {
  for (let n = 1; n <= 20_000; n += 1) assert.ok(hllCeiling(1, n) >= hllStored(n) - 1e-6, `${n}명`);
  assert.equal(steepest.toFixed(2), '8.52');
  assert.equal(((denseStored - BASE) / denseFrom).toFixed(2), '8.52');
  assert.ok(visitorBytes.hllCeiling > Math.max(visitorBytes.hll, visitorBytes.hllEven));
});

test('작은 예의 조회 수와 방문자', () => {
  const rows = figureOf('이벤트 여섯에서 무엇을 세어야 할까?').rows.map(({ label, cells }) => [label.slice(0, 2), ...cells.map((c) => c.text ?? c)]);
  const once = [...new Map(rows.map((row) => [row[0], row])).values()];
  const mine = (list, id) => list.filter(([, product]) => product === `상품 ${id}`);
  const people = (list) => new Set(list.map(([, , who]) => who)).size;
  assert.deepEqual([rows.length, once.length], [6, 5]);
  assert.deepEqual([people(mine(rows, 13)), people(mine(rows, 2)), people(rows)], [2, 2, 3]);
  assert.equal(new Set(rows.map(([, product, who]) => product + who)).size, 4);
  says(sectionText('세 숫자를 요구로 바꿉니다'), `상품 13의 조회는 ${mine(once, 13).length}건인데 온 대로 더하면 ${mine(rows, 13).length}건`, '2 + 2가 아니라', '상품 13의 두 명과 상품 2의 두 명');
});

test('초안의 크기', () => {
  const code = codeOf('초안의 크기, 하루 치').replace(/ +/g, ' ');
  const perItem = rankingBytes() / NEED.products;
  says(code, '항목 24바이트', '버킷 약 8바이트', '노드 약 46바이트', '글자 16바이트', `합계 약 ${comma(perItem)}바이트 × 100만 ≈ ${mib(rankingBytes())}`);
  near(24 + 8.4 + 46 + 16, perItem, 0.7);
  says(code, `36바이트 × 4,000만 ≈ ${gib(rawIds, 2)}`);
  says(chapter.symptom, `이틀 치 글자만 ${gib(rawIds * 2)}`, '메모리는 2GiB');
  says(partText('animation'), 'ID 36바이트', `글자만 서버마다 ${mib(perServer(rawIds))}`, '남은 512MiB를 넘습니다', `한 대에 ${server('hll')}쯤`, `"${server('hll')}쯤"`, '"가의 ID, 36바이트"', '"서버마다 512MiB"', '"512MiB를 넘음"');
  says(sectionText(DRAFT), `${comma(perItem)}바이트는 Redis 8.0`, `300만 명의 ID가 하루 ${mib(allVisitorIds)}라`);
  const bars = figureOf('초안에서 메모리를 많이 쓰는 쪽은?');
  assert.deepEqual(bars.rows.map((row) => row.display), ['2GiB', '180MiB', gib(rawIds * 2)]);
  assert.deepEqual(bars.rows.map((row) => row.value), [2048, Math.round((rankingBytes() * 2) / MIB), Math.round((rawIds * 2) / MIB)]);
  assert.equal(bars.max, bars.rows[2].value);
});

test('순위의 명령 수와 크기', () => {
  const text = sectionText(RANKING);
  const average = NEED.views / 86_400;
  near(average, 580, 5);
  near((average * 10) / NEED.servers, 1450, 5);
  says(text, '이틀 치가 180MiB', `하루 ${man(NEED.views)} 건은 평균 1초에 약 580건`, '한 대에 1,450건쯤', `하루 ${mib(rankingBytes())}를 들여 100만 개를`, '조회 수는 1%까지');
  says(codeOf('순위를 세고 읽기 (Redis)'), '1227은 본 날짜, 12월 27일', 'ZINCRBY views:1227 1 13', 'ZRANGE views:1227 0 99 REV WITHSCORES');
});

test('검색어의 정렬 집합과 Count-Min 칸', () => {
  const share = searchShare(100);
  const cells = countMinBytes(share * 0.01, 0.01);
  const ranking = gib(rankingBytes(SEARCH.kinds));
  const productCells = countMinBytes((viewsAt(100) / NEED.views) * 0.01, 0.01);
  says(cardText('근사 Top-K가 나은 때'), `하루 ${SEARCH.searches / 1e8}억 번의 검색에 ${man(SEARCH.kinds)} 가지`, `하루에 ${ranking}입니다`, `전체의 ${percent(share, 3)}이고, 그 1%까지만`, `약 ${mib(cells)} 필요`, `${mib(cells)}는 이 자료형의 크기가 아닙니다`);
  assert.deepEqual(cellsOf(figureOf('종류가 늘면 어느 쪽이 커질까?').rows),
    { '상품 100만 개': [mib(rankingBytes()), mib(productCells)], '검색어 5,000만 개': [ranking, mib(cells)] });
  says(figureText('종류가 늘면 어느 쪽이 커질까?'), '100등의 1%까지', '항목마다 1%');
});

test('요약의 크기를 설명한 문단', () => {
  const text = sectionText(VISITORS);
  assert.equal(REGISTERS, 16_384);
  assert.equal(standardError(REGISTERS), hllError);
  says(text, `칸 ${comma(REGISTERS)}개의 요약`, `표준 오차는 ${percent(hllError, 2)}`, `${percent(hllError * 3, 1)}를 넘는 일은 천 번에 세 번쯤`, '방문자는 2~3% 틀려도');
  says(text, `요약 하나는 12KB`, `실제로는 ${denseStored / 1024}KiB`, `상품 100만 개면 ${gib(visitorBytes.allDense)}라`);
  says(text, `짝 4,000만 개를 상품 100만 개로 나누면 상품 하나에 평균 ${NEED.pairs / NEED.products}명`, `칸 ${comma(REGISTERS)}개 가운데 40개쯤`, `약 ${comma(SPARSE_MAX)}바이트를 넘으면`, `모형에서는 ${comma(denseFrom)}명쯤`);
  says(text, 'k의 0.9제곱에 반비례', '똑같이 40명');
  says(text, `처음의 ${BASE}바이트를 뺀 ${comma(denseStored - BASE)}바이트를 ${comma(denseFrom)}명이 나눠, 한 명에 ${steepest.toFixed(2)}바이트`);
  near(visitorBytes.allDense / rawIds, 10, 0.5);
});

test('짝의 한도를 구하는 식', () => {
  const code = codeOf('방문자 요약을 넉넉히 센 크기와 짝의 한도').replace(/ +/g, ' ');
  const [base, slope] = [NEED.products * BASE, NEED.pairs * steepest];
  const [low, high] = [LIMIT, NEED.roomPerServer].map(pairLimit);
  says(code, `${BASE}바이트 × 상품 100만 ${mib(base)}`, `${steepest.toFixed(2)}바이트 × 짝 4,000만 ${mib(slope)}`, `합계 ${mib(base + slope)}`);
  says(code, `${mib(LIMIT)}에 들어가는`, `${mib(LIMIT)} × 4대 ÷ 이틀 ${mib(low.dayRoom)}`, `조회 수 - ${mib(rankingBytes())}`, `덧붙는 몫 -${mib(keysBytes())}`, `빈 요약 - ${mib(base)}`);
  says(code, `남은 ${mib(low.left)} ÷ ${steepest.toFixed(2)}바이트`, '하루 6,900만 개', `512MiB를 다 쓰면 ${mib(high.left)}가 남아`, '하루 9,700만 개');
  assert.deepEqual([low, high].map(({ pairs }) => Math.floor(pairs / 1e6)), [69, 97]);
  assert.equal(base + slope, visitorBytes.hllCeiling);
  assert.equal(productsThatFit(LIMIT), 2_000_000);
  says(sectionText(VISITORS), '짝은 하루 4,000만 개라 모형의 한도인 6,900만 개까지', '상품이 200만 개를 넘으면', `다만 ${server('hllCeiling')}는 네 대의 평균`);
});

test('방법마다의 메모리 표', () => {
  const names = {
    'ID를 모두 적음': 'ids', '8바이트 번호': 'wideNumbers', '작은 번호': 'smallNumbers', '요약, 모두 12KB': 'allDense',
    '요약, 인기 모형': 'hll', '요약, 모두 40명': 'hllEven', '요약, 비싼 분포': 'hllCeiling',
  };
  assert.deepEqual(Object.keys(experimentRows), Object.keys(names));
  Object.entries(names).forEach(([label, name]) =>
    assert.deepEqual(experimentRows[label], [mib(visitorBytes[name]), mib(dayBytes(visitorBytes[name])), server(name)], label));
  const fits = (room) => Object.values(names).filter((name) => perServer(dayBytes(visitorBytes[name])) < room);
  assert.deepEqual(fits(LIMIT), ['hll', 'hllEven', 'hllCeiling']);
  assert.deepEqual(fits(NEED.roomPerServer), ['smallNumbers', 'hll', 'hllEven', 'hllCeiling']);
  says(sectionText(VISITORS), `조회 수 ${mib(rankingBytes())}와, 키의 이름과 만료 시간처럼 키마다 덧붙는 ${mib(keysBytes())}`);
  says(sectionText(VISITORS), `작은 번호는 ${server('smallNumbers')}로 512MiB에는 들어가지만 400MiB는 넘습니다`, '인기 모형이 40명씩보다', '요약은 12KB에서', '손님마다 겹치지 않게 발급한 8바이트 번호', '21억 이하');
  assert.ok(2 ** 31 > 2.1e9);
});

test('번호로 정확히 세는 조건', () => {
  const rows = cellsOf(figureOf('어떤 조건이면 정확히 셀 수 있을까?').rows);
  const oneServer = (name) => [1, 2].map((days) => server(name, days));
  assert.deepEqual(rows, { '8바이트 번호': oneServer('wideNumbers'), '작은 번호': oneServer('smallNumbers'), '요약, 인기 모형': oneServer('hll') });
  const crowded = daily.filter((visitors) => visitors > 512);
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  near(sum(crowded.map((visitors) => numberSetBytes(visitors, NUMBER.wide))) / sum(crowded), 40, 1.5);
  assert.equal(Math.floor((smallProducts / NEED.products) * 100), 99);
  says(cardText('번호로 정확히 세기'), '집합이 512개 이하', '512명을 넘은', '평균 40바이트쯤', '상품의 99%는 512명 이하', '36글자 ID를 번호로', '한도는 400MiB', '2~3%도 틀리면');
  assert.ok(denseProducts > 0);
});

test('중복을 거르는 필터가 잃는 이벤트', () => {
  const [one, tenth] = [0.01, 0.001].map(bloomLoss);
  const lost = percent(one.average, 2);
  assert.deepEqual(cellsOf(figureOf('중복을 거르면 조회 수가 더 정확해질까?').rows), {
    '그냥 둠': ['0', `${percent(NEED.duplicate, 1)} 많음`],
    '틀릴 확률 1% 필터': [mib(one.bytes), `${lost} 적음`],
    '틀릴 확률 0.1% 필터': [mib(tenth.bytes), `${percent(tenth.average, 3)} 적음`],
  });
  near(one.last, 0.01, 0.0002);
  assert.ok(one.average > NEED.duplicate && tenth.average < NEED.duplicate);
  says(sectionText(AGAIN), '이벤트 1,000건 가운데 한 건쯤', '번호 5,000만 개를', '하루 5,000만 건을 담는', '이름은 1%지만', '필터가 5,000만 건으로 꽉 찬', `하루를 평균하면 ${lost}를 잃습니다`, '막으려던 0.1%보다', '0.1%짜리는', `요구가 1%인 화면에 ${mib(tenth.bytes)}와`, '중복이 0.1%쯤이고', '그 상품만 1%를 넘을');
});

test('담당을 해시로 정하면 번호가 치우쳐도 한 서버에 몰리지 않는다', () => {
  const popular = daily;
  const shapes = {
    '번호가 1씩, 인기 모형': numbered(popular, 1), '짝수뿐, 인기 모형': numbered(popular, 2),
    '짝수뿐, 비싼 분포': numbered(costly(), 2), '한쪽에 몰림': crowdedOnOne(),
  };
  const label = '한 서버에 몰리면 한도 400MiB를 넘을까?';
  const rows = cellsOf(figureOf(label).rows);
  const both = (products) => [byRemainder, byHash].map((place) => mib(busiest(products, place)));
  assert.deepEqual(rows, Object.fromEntries(Object.entries(shapes).map(([name, products]) => [name, both(products)])));
  Object.values(shapes).forEach((products) => assert.ok(busiest(products, byHash) < LIMIT));
  near(crowdedOnOne().reduce((sum, { visitors }) => sum + visitors, 0), NEED.pairs, 1);
  says(figureText(label), '나머지가 0인 상품 2만 개에 1,800명씩');
  assert.deepEqual([...new Set([10, 20, 30, 40].map((id) => byRemainder(id)))].sort(), [0, 2]);
  assert.deepEqual([byHash(13), byHash(13, 5)], [3, 2]);
  says(sectionText(SPLIT), '번호가 10씩 늘어 모두 짝수면 나머지가 0과 2뿐', '13의 해시는 945058907이고 4로 나눈 나머지는 3이라, 상품 13은 3번 서버', '번호를 4로 나눈', '해시한 값을 4로', `요약은 ${denseStored / 1024}KiB에서 멈춰`);
  assert.equal(945058907 % 4, 3);
});

test('담당 서버와 같은 동점 규칙이면 100개씩 400개로 맞고, 아무 데나 보내면 틀린다', () => {
  const shape = { products: 20_000, orders: 400_000, servers: 4, seed: 3 };
  const owned = sales({ ...shape, route: ROUTES.byProduct });
  const spread = sales({ ...shape, route: ROUTES.anywhere });
  assert.deepEqual(mergeTops(owned, 100, 100), exactTop(owned, 100));
  assert.notDeepEqual(mergeTops(spread, 100, 100), exactTop(spread, 100));
  // 상위 100개가 모두 한 서버에 몰려도 100개씩이면 빠지지 않고, 25개씩이면 빠진다
  const crowded = [new Map(Array.from({ length: 200 }, (_, i) => [i, 1000 - i])), new Map([[900, 1]]), new Map(), new Map()];
  assert.deepEqual(mergeTops(crowded, 100, 100), exactTop(crowded, 100));
  assert.notDeepEqual(mergeTops(crowded, 25, 100), exactTop(crowded, 100));
  says(sectionText(SPLIT), '서버마다 100개씩 400개만', '100등과 동점인', '상위 100개를 받아 합쳐도 틀릴');
  assert.deepEqual(chapter.predict.options.map((option) => option.text), ['25개씩', '100개씩', '100만 개 모두']);
  says(partText('predict'), '전체 상위 100개를 얻으려면', '넷이 똑같이 25개씩', '상위 상품 40개가 몰리면 15개를', '전체 100등 안의 상품은 자기 서버에서도 100등 안', '상위 100개가 모두 한', '101등인 상품은 전체에서도 100등 안');
});

test('규칙이 다른 동점이면 100개씩으로 모자란다', () => {
  const tied = [new Map([['3', 5], ['2', 5]]), new Map([['1', 4]])];
  const reverse = (list) => [...list].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1));
  const ascending = (list) => [...list].sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]));
  const received = tied.flatMap((counts) => reverse(counts).slice(0, 1));
  const everything = tied.flatMap((counts) => [...counts]);
  assert.deepEqual(reverse(received)[0], reverse(everything)[0]);
  assert.notDeepEqual(ascending(received)[0], ascending(everything)[0]);
});

test('네 서버의 구성에 적은 숫자', () => {
  const text = sectionText(SPLIT);
  const busy = ((NEED.views / 86_400) * 10) / NEED.servers;
  says(text, `이틀 치는 모두 ${mib(dayBytes() * 2)}쯤`);
  near(busy * 4, 5800, 20);
  near((busy * 3 + busy * NEED.servers) / (busy * 3), 2.3, 0.05);
  says(text, '명령이 약 2.3배', '초당 5,800개쯤', '80%에 닿으면', '맡은 상품, 곧 4분의 1', '1분마다 네 요약을');
  const config = codeOf('집계용 Redis의 설정');
  says(config, 'port 6380', `maxmemory ${LIMIT / MIB}mb`, 'maxmemory-policy noeviction', 'save ""', 'appendonly no');
  const commands = codeOf('상품 13의 조회 하나가 하는 일 (Redis)');
  says(commands, '담당인 3번 서버', 'ZINCRBY views:1227 1 13', 'PFADD visitors:1227:13 <', 'PFADD visitors:1227 <', '한국 시각 12월 29일 0시');
  assert.equal(Number(commands.match(/EXPIREAT visitors:1227:13 (\d+) NX/)[1]), Date.parse('2026-12-29T00:00:00+09:00') / 1000);
  const label = '서버 한 대가 멈추면 어디서 다시 셀까?';
  says(figureText(label), '화면은 1분마다', '네 서버가 낸 400개에서 100개', '상품의 4분의 1이', '3번 서버가 맡은', '"0~2번 서버"', '"3번 서버"', '"100개씩 냄"', '"100개를 냄"', '1분마다 400개에서 100개', '"3번이 멈춤"');
});

test('복제본을 함께 두면 한도를 둘로 나눈다', () => {
  const each = LIMIT / 2;
  says(cardText('멈춰도 순위를 이어 가려면'), `한도를 ${mib(each)}씩`, `인기 모형의 ${server('hll')}는 들어가지만 벌써 ${percent(perServer(dayBytes()) / each)}`, `비싼 분포의 ${server('hllCeiling')}는 들어가지 않습니다`);
  assert.ok(perServer(dayBytes()) < each && perServer(dayBytes(visitorBytes.hllCeiling)) > each);
});

test('정산에 쓸 때의 오차', () => {
  const text = sectionText(CHANGE);
  const [rank, wrong] = [viewsAt(100), Math.round(NEED.visitors * 0.0081)];
  assert.equal(wrong, 24_300);
  says(text, '상위 100개 상품의 판매자', `100등은 조회의 ${percent(rank / NEED.views, 3)}, 하루 2만 ${comma(rank - 20_000)}건`, '중복 0.1%가 고르게', `${comma(rank * NEED.duplicate)}건이 더 붙습니다`, `101등과의 차이는 ${comma(gapAfter(100))}건`);
  says(text, `한 명당 100원의`, `300만 명의 0.81%는 2만 ${comma(wrong - 20_000)}명, ${(wrong * 100) / 10_000}만 원`);
  says(codeOf('장려금을 줄 상품 100개 (SQL)'), "DATE '2026-12-27'", 'LIMIT 100', '한국 시각의 날짜');
});

test('30일로 늘릴 때의 크기', () => {
  const text = sectionText(CHANGE);
  says(text, '하루가 아니라 30일이라면', '키를 30일 치 두면', `${mib(dayBytes())}의 30배, 약 ${gib(dayBytes() * 30)}`);
  says(text, `요약만 하루 ${mib(visitorBytes.hll)}, 30일에 ${gib(visitorBytes.hll * 30)}`, '30개를 두면 12KB × 30, 360KB', '어제까지 29일의 합계', '더하면 30일 순위', '30일짜리 요약 하나에 계속 더하면 31일 전의', '1분이던 요구', '‘어제까지 30일’');
  const label = '30일 치를 날마다 모두 두어야 할까?';
  assert.deepEqual(cellsOf(figureOf(label).rows), {
    '조회 수': ['둘 다 됨', '29일 합계와 오늘'], '전체 방문자': ['더하기만 됨', '하루 요약 30개'], '상품마다의 방문자': ['더하기만 됨', '밤에 센 숫자'],
  });
  says(figureText(label), '30일 치에서 31일 전의');
});

test('결과 키를 다시 쓰면 기간이 지난 손님이 남고, 새로 만들면 남지 않는다', () => {
  const merge = (target, days) => new Set([...target, ...days.flat()]);
  const days = [['가'], ['나'], ['다']];
  const yesterday = merge([], days.slice(0, 2));
  assert.deepEqual([merge(yesterday, days.slice(1)).size, merge([], days.slice(1)).size], [3, 2]);
});

test('다섯 대로 늘릴 때의 이동과 크기', () => {
  const keys = Array.from({ length: 20_000 }, (_, i) => `product:${i}`);
  near(movedShare(keys, byModulo(4), byModulo(5)), 0.8, 0.02);
  near(movedShare(keys, byRing(4, 256, 1), byRing(5, 256, 1)), 0.2, 0.04);
  const text = sectionText(CHANGE);
  says(text, '나머지 연산은 상품의 80%', '일관 해싱은 20%쯤', '되니 20%도 좋은', '“12월 28일의 키부터', '27일의 늦은 이벤트', `함께 있어 ${mib(growth.firstDay)}쯤이고, 이튿날부터 ${mib(growth.after)}쯤`);
  near(64 / 5, 13, 0.3);
  const card = cardText('자정까지 기다릴 수 없다면');
  says(card, '조각 64개로 나눠', 'views:1227:0부터 views:1227:63까지', '64개 가운데 평균 13개쯤', `조각마다 100개씩 ${comma(64 * 100)}개`, '자기 몫인 5분의 1만');
  assert.deepEqual(cellsOf(figureOf('낮에 늘리면 무엇을 옮겨야 할까?').rows)['조각 64개'], ['평균 13개, 값까지', '아무 때나']);
});

test('낮에 규칙을 바꾸면 한 상품의 조회 수가 두 서버로 갈린다', () => {
  const label = '서버를 언제 늘려야 조회 수가 나뉘지 않을까?';
  const figure = figureOf(label);
  assert.deepEqual(figure.columns, ['3번 서버', '2번 서버']);
  const row = (count, servers) => [3, 2].map((at) => (byHash(13, servers) === at ? String(count) : '없음'));
  const add = (a, b) => a.map((cell, i) => (Number(cell) || 0) + (Number(b[i]) || 0)).map((sum) => (sum ? String(sum) : '없음'));
  const day = (afternoon) => ({ '오늘 오전': row(60, 4), '오늘 오후': row(40, afternoon), '오늘의 키': add(row(60, 4), row(40, afternoon)), '내일의 키': row(80, 5) });
  assert.deepEqual(figure.states.map((state) => cellsOf(state.rows)), [day(5), day(4)]);
  says(figureText(label), '상품 13의 이틀입니다. 오늘 오전에 60번, 오후에 40번 조회됐고, 내일은 80번', '네 대일 때 담당은 3번, 다섯 대일 때는 2번', '합계는 100인데 순위에는 60과 40이', '끝까지 3번에, 내일의 키는 처음부터 2번에');
});

test('마지막 결론과 설명하기의 답', () => {
  const busiestCostly = mib(busiest(numbered(costly(), 2), byHash));
  says(sectionText(STEPS), '이 조건에서는 2GiB로 됩니다', `서버마다 ${server('hll')}, 비싼 분포에서도 평균 ${server('hllCeiling')}, 가장 많이 쓰는 서버가 ${busiestCostly}`, '상품이 100만 개, 짝이 하루 6,900만 개 아래');
  says(partText('explain'), '어차피 1% 틀려도', `하루 ${mib(rankingBytes())}이고`, `이틀에 ${gib(rawIds * 2)}`, `가장 많이 쓰는 서버가 ${busiestCostly}입니다`);
});

test('연습 문제의 답은 규칙의 순서와 같고 크기도 맞다', () => {
  const byLabel = Object.fromEntries(chapter.practice.cases.map((item) => [item.label, item]));
  const best = Object.fromEntries(Object.entries(byLabel).map(([label, item]) =>
    [label, Object.entries(item.judge).find(([, judged]) => judged.fit === 'best')[0]]));
  assert.deepEqual(best, { '입점사 순위': 'zset', '행사 방문자': 'hll', '판매 장려금': 'db', '인기 검색어': 'topk' });
  const saysCase = (label, ...phrases) => says(JSON.stringify(byLabel[label]), ...phrases);
  near(sortedSetBytes(50_000, 7) / 1e6, 5, 0.2);
  saysCase('입점사 순위', '입점사 5만 곳을', '메모리는 100MiB', '100바이트로 잡아도 5만 곳이면 5MB쯤', '5만 곳을 모두');
  const events = 200 * 30;
  assert.equal(gib(events * 50_000 * NEED.idBytes, 0), '10GiB');
  assert.ok(events * 50_000 * 8 > 200 * MIB);
  assert.ok(0.03 > hllError * 3);
  saysCase('행사 방문자', '행사 200개에 저마다 하루 5만 명', '최대 30일입니다', '오차가 드물게 3%를 넘어도 됩니다', '메모리는 200MiB', '글자만 10GiB', `200개 × 30일은 요약 ${comma(events)}개, 14KiB씩 ${mib(events * denseStored)}`, '3%를 넘는', '최대 30일 치를');
  saysCase('인기 검색어', `하루 ${SEARCH.searches / 1e8}억 번 검색하고, 검색어는 ${man(SEARCH.kinds)} 가지`, '메모리는 500MiB', `하루 ${gib(rankingBytes(SEARCH.kinds))}입니다. 500MiB의 아홉 배`);
  assert.equal(Math.floor(rankingBytes(SEARCH.kinds) / (500 * MIB)), 9);
});

test('요구와 결론에 쓰는 한도를 자리마다 확인한다', () => {
  says(figureText('화면마다 얼마나 틀려도 될까?'), '방문자는 드물게 3%를 넘겨도 됩니다');
  assert.ok(0.03 > hllError * 3 && hllError * 3 > 0.02);
  says(sectionText(VISITORS), `약 ${comma(SPARSE_MAX)}바이트를 넘으면 12KB짜리로`, '가장 비싼 때는 막 12KB짜리로 바뀐 직후', 'Redis 8.0의 구조로');
  says(cardText('번호로 정확히 세기'), '8바이트 번호 하나에 평균 40바이트쯤');
  says(cardText('근사 Top-K가 나은 때'), '100등 검색어는 전체의 0.032%');
  says(sectionText(CHANGE), '세 숫자를 30일로 늘리는 방법');
  says(sectionText(AGAIN), '조회 수에는 1이 더 붙습니다');
  says(sectionText(SPLIT), '해시는 CRC32로');
  says(partText('situation'), '많이 본 상품 100개');
});

test('정하는 순서의 번호와 서로 가리키는 번호가 맞는다', () => {
  const { steps } = chapter.sections.at(-1).blocks.find((block) => block.steps);
  assert.deepEqual(steps.map(({ symptom }) => Number.parseInt(symptom, 10)), [1, 2, 3, 4, 5]);
  says(steps[0].judge, '2번으로');
  says(steps[1].judge, '3번으로');
  says(steps[2].judge, '1번의 값에');
  says(sectionText(STEPS), '크게 다르면 2번부터');
});

const chaptersIn = (value) => [...JSON.stringify(value).matchAll(/(\d+)장/g)].map(([, number]) => Number(number));
test('절마다 가리키는 장 번호', () => {
  const byTitle = Object.fromEntries(chapter.sections.map((section) => [section.title, chaptersIn(section.blocks)]));
  assert.deepEqual(byTitle, CHAPTERS);
});

test('나눈 방문자의 합은 하루의 짝과 같다', () =>
  [skewed, even].forEach((split) => near(split(NEED.pairs, NEED.products).reduce((a, b) => a + b, 0), NEED.pairs, 1)));
