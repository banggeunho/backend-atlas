import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createLfu, createLru, createRedisLfu, createSampledLru, createSieve } from './caches.mjs';
import { createLru as createValueLru, createProducts } from './lru.mjs';
import { createRandom } from './random.mjs';
import { bars, chapter, code, experiment, runCode, states, table, text } from './manuscript.mjs';
import { SEEDS, summarize } from './report.mjs';
import { SHOP, rate, run } from './simulate.mjs';

const percent = (window) => `${window.mean.toFixed(1)}%`;
const says = (...parts) => parts.forEach((part) => assert.ok(text.includes(part), `원고에 없음: ${part}`));
const near = (actual, expected) => assert.equal(actual.toFixed(1), expected);
const replay = (cache, keys) => keys.map((key) => (cache.touch(key) ? '있음' : '없음'));

test('본문의 작은 예: 세 칸짜리 캐시에 A A B, 배치 1 2 3, 다시 A', () => {
  const lru = createLru({ limit: 3 });
  assert.deepEqual(replay(lru, ['A', 'A', 'B']), ['없음', '있음', '없음']);
  assert.deepEqual([replay(lru, [1]), lru.keys()], [['없음'], ['A', 'B', 1]]);
  assert.deepEqual([replay(lru, [2]), lru.keys()], [['없음'], ['B', 1, 2]]);
  assert.deepEqual([replay(lru, [3]), lru.keys()], [['없음'], [1, 2, 3]]);
  assert.deepEqual(replay(lru, ['A']), ['없음']);

  const lfu = createLfu({ limit: 3 });
  replay(lfu, ['A', 'A', 'B']);
  assert.deepEqual([replay(lfu, [1]), lfu.keys()], [['없음'], ['A', 'B', 1]]);
  assert.deepEqual([replay(lfu, [2]), lfu.keys()], [['없음'], ['A', 1, 2]]);
  assert.deepEqual([replay(lfu, [3]), lfu.keys()], [['없음'], ['A', 2, 3]]);
  assert.deepEqual(replay(lfu, ['A']), ['있음']);
});

test('줄이는 LFU: 횟수가 같아지면 더 오래전에 쓴 것을 버린다', () => {
  // 네 번째 요청에서 절반으로 줄어 A(두 번)와 B(한 번)가 모두 1이 된다. B를 더 나중에 썼다.
  const lfu = createLfu({ limit: 2, halveEvery: 4 });
  replay(lfu, ['A', 'A', 'B', 1]);
  assert.deepEqual(lfu.keys().toSorted(), [1, 'B']);
});

test('SIEVE: 쓰인 것은 표시만 지우고 남기며, 쓰이지 않은 것을 버린다', () => {
  const sieve = createSieve({ limit: 3 });
  replay(sieve, ['A', 'A', 'B', 1]);
  replay(sieve, [2]);
  assert.deepEqual(sieve.keys(), ['A', 1, 2]);
  replay(sieve, [3]);
  assert.deepEqual(sieve.keys(), ['A', 2, 3]);
});

test('어느 캐시도 한도를 넘지 않고, 방금 넣은 키는 남아 있다', () => {
  const random = createRandom(9);
  const makers = [createLru, createSampledLru, createLfu, createSieve, (o) => createLfu({ ...o, halveEvery: 50 })];
  for (const make of makers) {
    const cache = make({ limit: 20, random });
    for (let i = 0; i < 5_000; i += 1) {
      const key = Math.floor(random() * 100);
      cache.touch(key);
      const keys = cache.keys();
      assert.ok(keys.length <= 20 && keys.includes(key) && new Set(keys).size === keys.length);
    }
  }
});

test('LRU: 배치를 섞으면 전체는 조금, 배치 직후는 크게 내려간다', () => {
  const none = summarize({ policy: 'lru' });
  const batch = summarize({ policy: 'lru', batch: 'cache' });
  near(none.all.mean, '47.6'); near(batch.all.mean, '47.4');
  near(batch.before.mean, '47.7'); near(batch.first.mean, '19.9'); near(batch.second.mean, '36.0');
  near(none.first.mean, '48.0'); near(none.second.mean, '47.3'); near(batch.late.mean, '47.7');
  SEEDS.forEach((_, i) => {
    assert.ok(none.all.each[i] - batch.all.each[i] < 0.5);
    assert.ok(none.first.each[i] - batch.first.each[i] > 20);
    assert.ok(none.second.each[i] - batch.second.each[i] > 5);
  });
});

test('배치를 섞은 다른 방법들', () => {
  const lru = summarize({ policy: 'lru', batch: 'cache' });
  const sampled = summarize({ policy: 'sampled', batch: 'cache' });
  const lfu = summarize({ policy: 'lfu', batch: 'cache' });
  const halved = summarize({ policy: 'lfuHalved', batch: 'cache' });
  const sieve = summarize({ policy: 'sieve', batch: 'cache' });
  const bypass = summarize({ policy: 'lru', batch: 'bypass' });
  const row = (s) => [s.all, s.before, s.first, s.second].map((w) => w.mean.toFixed(1));
  assert.deepEqual(row(sampled), ['46.9', '47.4', '19.6', '36.0']);
  assert.deepEqual(row(lfu), ['56.1', '56.5', '56.4', '55.9']);
  assert.deepEqual(row(halved), ['54.1', '55.8', '50.2', '45.7']);
  assert.deepEqual(row(sieve), ['56.3', '56.6', '56.5', '55.9']);
  assert.deepEqual(row(bypass), ['47.6', '47.7', '48.0', '47.3']);
  SEEDS.forEach((_, i) => {
    assert.ok(Math.abs(sampled.first.each[i] - lru.first.each[i]) < 4);
    for (const safe of [lfu, sieve, bypass]) assert.ok(safe.first.each[i] - lru.first.each[i] > 20);
  });
});

test('인기 상품이 바뀌면 횟수를 줄이지 않는 LFU가 가장 늦게 따라간다', () => {
  const [lru, lfu, halved, sieve] = ['lru', 'lfu', 'lfuHalved', 'sieve'].map((policy) => summarize({ policy, changeAt: 100_000 }));
  const row = (s) => [s.before, s.first, s.late].map((w) => w.mean.toFixed(1));
  assert.deepEqual(row(lru), ['47.7', '34.1', '47.7']);
  assert.deepEqual(row(lfu), ['56.5', '8.1', '23.8']);
  assert.deepEqual(row(halved), ['55.8', '33.6', '52.4']);
  assert.deepEqual(row(sieve), ['56.6', '17.5', '50.9']);
  SEEDS.forEach((_, i) => {
    assert.ok(lru.first.each[i] - lfu.first.each[i] > 15);
    assert.ok(lru.late.each[i] - lfu.late.each[i] > 15);
    assert.ok(halved.late.each[i] > lru.late.each[i]);
  });
});

test('본문의 LRU: 읽으면 맨 뒤로 가고, 넘치면 맨 앞을 버린다', () => {
  const cache = createValueLru(3);
  ['A', 'B', 'C'].forEach((key) => cache.set(key, key.toLowerCase()));
  assert.deepEqual(cache.order(), ['A', 'B', 'C']);
  assert.equal(cache.get('A'), 'a');
  assert.deepEqual(cache.order(), ['B', 'C', 'A']);
  cache.set('D', 'd');
  assert.deepEqual(cache.order(), ['C', 'A', 'D']);
  assert.equal(cache.get('B'), undefined);
  cache.set('C', 'new');
  assert.deepEqual([cache.get('C'), cache.order()], ['new', ['A', 'D', 'C']]);
});

test('배치의 조회는 캐시의 순서와 내용을 바꾸지 않는다', async () => {
  const cache = createValueLru(2);
  const asked = [];
  const db = { findProduct: async (id) => { asked.push(id); return id === 99 ? undefined : { id }; } };
  const products = createProducts({ cache, db });
  await products.getProduct(1);
  await products.getProduct(2);
  for (const id of [1, 2, 3, 4]) await products.readForBatch(id);
  assert.deepEqual(cache.order(), [1, 2]);
  await products.getProduct(1);
  await products.getProduct(99);
  assert.deepEqual([asked, cache.order()], [[1, 2, 1, 2, 3, 4, 99], [2, 1]]);
});

test('배치 때문에 놓친 캐시 히트는 18만 건 가운데 500건이 안 된다', () => {
  const none = summarize({ policy: 'lru' });
  const batch = summarize({ policy: 'lru', batch: 'cache' });
  const lost = ((none.all.mean - batch.all.mean) / 100) * 180_000;
  assert.ok(lost > 400 && lost < 500, `${lost}`);
});

test('표본 다섯 개로 고른 키가 얼마나 오래된 것인지', () => {
  const chance = (share) => (100 * (1 - (1 - share) ** 5)).toFixed(0);
  assert.deepEqual([0.5, 0.2, 0.1, 0.01].map(chance), ['97', '67', '41', '5']);
});

test('원고의 첫 실험 표: LRU에 배치를 섞기 전과 뒤', () => {
  const none = summarize({ policy: 'lru' });
  const batch = summarize({ policy: 'lru', batch: 'cache' });
  const rows = experiment('상품 2만 개, 1,000칸짜리');
  ['all', 'before', 'first', 'second', 'late'].forEach((w, i) => assert.deepEqual(rows[i].slice(1), [percent(none[w]), percent(batch[w])]));
  assert.equal(chapter.situation.facts[1].value, `${percent(none.all)} → ${percent(batch.all)}`);
  assert.equal(chapter.situation.facts[2].value, `${percent(none.first)} → ${percent(batch.first)}`);
  const asked = [none, batch].map((s) => Math.round(1_000 - s.first.mean * 10));
  assert.equal(chapter.situation.facts[3].value, `${asked[0]}건 → ${asked[1]}건`);
  assert.equal(Math.round(batch.batchMisses), 19_937);
  assert.equal(summarize({ policy: 'lru', batch: 'bypass' }).batchMisses, 20_000);
  says(`손님 ${asked[1]}건`, '배치 19,937건도 받음', `손님 ${asked[0]}건`, '20,000건은 그대로');
  const minute = (count) => Math.round(count / 8);
  assert.deepEqual([minute(asked[0]), Math.round(minute(asked[1] + batch.batchMisses) / 100) * 100], [65, 2_600]);
  says('1분에 65개쯤이던 것이 배치 중에 2,600개쯤');
});

test('원고의 둘째 실험 표: 규칙마다 평소, 배치 중, 순위가 바뀐 뒤', () => {
  const rows = ['lru', 'sampled', 'lfu', 'lfuHalved'].map((policy) => {
    const batch = summarize({ policy, batch: 'cache' });
    const changed = summarize({ policy, changeAt: SHOP.batchAt });
    return [batch.before, batch.first, changed.first, changed.late].map(percent);
  });
  assert.deepEqual(experiment('모두 1,000칸이고').map((row) => row.slice(1)), rows);
});

test('줄이는 주기: 배치를 견디는 힘과 바뀐 인기를 따라가는 속도를 맞바꾼다', () => {
  const row = (policy, cacheOptions) => {
    const batch = summarize({ policy, batch: 'cache', cacheOptions });
    const often = summarize({ policy, changeEvery: 2_000, cacheOptions });
    return [batch.first, batch.second, often.all].map(percent);
  };
  const periods = [2_000, 5_000, 10_000, 20_000].map((halveEvery) => row('lfuHalved', { halveEvery }));
  assert.deepEqual(table('횟수를 자주 줄이면').map((r) => r.slice(1)), [...periods, row('lru')]);
  says(`**${periods[2][1]}**까지 내려갑니다`);
  const shop = { ...SHOP, limit: 4_000 };
  for (const policy of ['lru', 'lfuHalved']) assert.equal(summarize({ policy, changeEvery: 2_000, shop }).all.mean.toFixed(0), '48');
});

test('연습 문제의 밤 점검: 순위가 자주 바뀌면 배치를 섞어도 LFU가 가장 낮고, 우회가 가장 낫다', () => {
  const nightly = (policy, batch) => summarize({ policy, batch, changeEvery: 2_000 });
  const [bypass, lru, lfu] = [nightly('lru', 'bypass'), nightly('lru', 'cache'), nightly('lfuHalved', 'cache')];
  SEEDS.forEach((_, i) => {
    assert.ok(bypass.all.each[i] - lru.all.each[i] < 0.5 && lru.all.each[i] - lfu.all.each[i] > 5);
    assert.ok(bypass.first.each[i] - Math.max(lru.first.each[i], lfu.first.each[i]) > 8);
  });
  const { judge } = chapter.practice.cases[0];
  assert.deepEqual(['bypass', 'lru', 'lfu'].map((id) => judge[id].fit), ['best', 'poor', 'poor']);
});

test('배치 중에 살아남는 상품: 순위별 히트율과, 히트한 상품을 바로 전에 쓴 쪽', () => {
  const pairs = SEEDS.map((seed) => [run({ policy: 'lru', seed }), run({ policy: 'lru', seed, batch: 'cache' })]);
  const B = SHOP.batchAt;
  const groups = [[1, 3], [4, 10], [11, 50], [51, 1_000], [1_001, SHOP.products]];
  const shown = groups.map(([from, to]) => [0, 1].map((side) => {
    let [asked, hit] = [0, 0];
    for (const pair of pairs) for (let i = B; i < B + 1_000; i += 1) {
      const inside = pair[side].ranks[i] >= from && pair[side].ranks[i] <= to ? 1 : 0;
      asked += inside;
      hit += inside * pair[side].hits[i];
    }
    return `${((100 * hit) / asked).toFixed(0)}%`;
  }));
  assert.deepEqual(table('배치 중에는 어떤').map((row) => row.slice(1)), shown);
  assert.equal(SHOP.limit / SHOP.batchPerRequest, 50);
  const seen = pairs.flatMap(([, { causes }]) => causes.slice(B, B + 1_000)).filter(Boolean);
  const perRun = (who) => Math.round(seen.filter((cause) => cause === who).length / SEEDS.length);
  const parts = ['배치 중 손님', '배치', '배치 전 손님'].map(perRun);
  assert.equal(parts[0] + parts[1] + parts[2], Math.round(seen.length / SEEDS.length));
  says(`히트는 ${Math.round(seen.length / SEEDS.length)}건`, `**${parts[0]}건**은 배치가 도는`, `${parts[1]}건은 배치가 막`, `${parts[2]}건은 배치 전에`, '손님의 요청 50건이면');
});

test('배치를 늦추면 얕아지는 대신 오래 낮다', () => {
  const during = (requests) => {
    const shop = { ...SHOP, batchPerRequest: SHOP.products / requests };
    const each = SEEDS.map((seed) => rate(run({ policy: 'lru', seed, batch: 'cache', shop }).hits, SHOP.batchAt, SHOP.batchAt + requests));
    return ((100 * each.reduce((a, b) => a + b)) / each.length).toFixed(0);
  };
  assert.deepEqual([100, 10_000, 20_000].map(during), ['7', '35', '39']);
  says('100건 동안 몰아서 읽으면 배치 중 히트율은 7%, 1만 건에 걸쳐 천천히 읽으면 35%, 2만 건이면 39%');
});

test('캐시가 상품의 95%를 담으면 배치를 섞어도 거의 떨어지지 않는다', () => {
  const shop = { ...SHOP, limit: SHOP.products * 0.95 };
  const [none, batch] = ['none', 'cache'].map((kind) => summarize({ policy: 'lru', batch: kind, shop }));
  assert.ok(none.first.mean - batch.first.mean < 1, `${none.first.mean} ${batch.first.mean}`);
});

test('하루를 18만 건으로 보면 1,000건은 8분이고, 한 시간 평균은 5%포인트만 내려간다', () => {
  const none = summarize({ policy: 'lru' });
  const batch = summarize({ policy: 'lru', batch: 'cache' });
  const lost = [none.first.mean - batch.first.mean, none.second.mean - batch.second.mean].reduce((a, b) => a + b) * 10;
  const day = SHOP.requests - SHOP.warmup;
  assert.deepEqual([day / 1_440, 1_000 / (day / 1_440), day / 24, Math.round(lost / 10) * 10, Math.round((100 * lost) / (day / 24))], [125, 8, 7_500, 390, 5]);
  says('1분에 125건', '**8분**', '7,500건 가운데 390건쯤, 5%포인트쯤');
});

test('Redis의 LFU 규칙: 요청이 적으면 줄이는 간격을 늘려야 배치를 견딘다', () => {
  const during = [1, 10, 100].map((decayMinutes) => percent(summarize({ policy: 'redisLfu', batch: 'cache', cacheOptions: { decayMinutes } }).first));
  assert.deepEqual(Object.values(bars('`allkeys-lfu`로 바꾸면')), during);
  const often = [1, 10, 100].map((decayMinutes) => percent(summarize({ policy: 'redisLfu', changeEvery: 2_000, cacheOptions: { decayMinutes } }).all));
  says(`차례로 ${often.join(', ')}였습니다`);
});

test('Redis의 LFU 규칙: 새 키는 5에서 시작하고 쓰지 않은 분만큼 줄어든다', () => {
  let now = 0;
  const cache = createRedisLfu({ limit: 3, random: createRandom(3), minute: () => now });
  replay(cache, ['A', 'A', 'B', 'C']);
  now = 10;
  replay(cache, ['B', 'C', 'D']);
  assert.ok(!cache.keys().includes('A') && cache.keys().length === 3);
});

test('원고의 세 칸 예: LRU와 LFU의 상태 표', () => {
  const written = states('배치가 상품 셋을');
  const contents = (make) => {
    const cache = make({ limit: 3 });
    replay(cache, ['A', 'A', 'B']);
    return [[], [1], [2], [3]].map((keys) => { replay(cache, keys); return cache.keys().map(String).toSorted(); });
  };
  const read = (rows) => rows.map((row) => row[1].replace(/\(\d\)/g, '').split(', ').toSorted());
  assert.deepEqual(read(written.lru), contents(createLru));
  assert.deepEqual(read(written.lfu), contents(createLfu));
});

test('원고의 코드가 실습 코드와 같다', () => {
  const lab = readFileSync(new URL('./lru.mjs', import.meta.url), 'utf8').replace(/^ {2}/gm, '');
  const flat = (source) => source.replace(/^\s+/gm, '');
  const { createLru: written } = runCode(code('Map 하나로'), 'createLru');
  const cache = written(2);
  ['A', 'B'].forEach((key) => cache.set(key, key));
  cache.get('A');
  cache.set('C', 'C');
  assert.deepEqual(['A', 'B', 'C'].map((key) => cache.get(key)), ['A', undefined, 'C']);
  assert.ok(flat(lab).includes(flat(code('손님과 배치의')).trim()));
});

test('원고의 크기 계산', () => {
  const mib = (products, lists) => `${Math.round((products * 2 + lists * 500) / 1024)}MiB`;
  assert.deepEqual(Object.values(bars('같은 1,000개라도')), [mib(1_000, 0), mib(900, 100), mib(0, 1_000)]);
  assert.deepEqual(Object.values(bars('버린 키는 얼마나')), ['97%', '67%', '41%', '5%']);
});

test('SIEVE 카드의 값', () => {
  const batch = summarize({ policy: 'sieve', batch: 'cache' });
  const changed = summarize({ policy: 'sieve', changeAt: SHOP.batchAt });
  says(`배치 중에도 ${percent(batch.first)}`, `직후에는 ${percent(changed.first)}`);
});
