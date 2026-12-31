import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { redeliver } from './crash.mjs';
import { createCache, visit } from './lookup.mjs';
import { overfill, replay } from './measure.mjs';
import { anyOf, bitsFor, bitsPerKey, eachFor, falseRate, hashCount, onShare } from './theory.mjs';
import { clear, maybeHas, onBits, ownersOf, spots } from './toy.mjs';

const CHAPTER = new URL('../../content/data-structures/08-bloom-filter.json', import.meta.url);
const book = { skip: !existsSync(CHAPTER) };
const chapter = () => JSON.parse(readFileSync(CHAPTER, 'utf8'));
const blocks = (type) => chapter().sections.flatMap((s) => s.blocks).filter((b) => b[type]).map((b) => b[type]);
const figures = () => [...blocks('figure'), ...blocks('card').map((c) => c.figure).filter(Boolean)];
const rowsOf = (answers, state) => {
  const { diagram } = figures().find((f) => f.answers.startsWith(answers));
  const rows = state ? diagram.states.find((s) => s.id === state).rows : diagram.rows;
  return rows.map((r) => [r.label, ...(r.cells?.map((c) => c.text ?? c) ?? [r.display])]);
};
const outputOf = (index) => blocks('experiment')[index].output.split('\n').slice(1).map((l) => l.split('\t'));
// 굵은 글씨와 코드 표시를 뗀 본문에서 찾는다.
const says = (...texts) => {
  const prose = JSON.stringify(chapter()).replace(/\*\*|`/g, '');
  texts.forEach((text) => assert.ok(prose.includes(text), `원고에 없음: ${text}`));
};

const MIB = 1024 * 1024;
const KEPT = 300_000_000;
const mib = (bits) => Math.round(bits / 8 / MIB);
const comma = (n) => n.toLocaleString('en-US');
const range = (list) => [Math.min(...list), Math.max(...list)];
const span = ([low, high]) => (low === high ? low : `${low}~${high}`);
const SEEDS = [1, 2, 3];
// node:26.15.1-slim에서 잰 값(run.sh)
const SET_MIB_PER_MILLION = 72.48;
const SET_BYTES_AFTER_GROWTH = 94.7;

test('작은 예: 75는 확실히 없고 53은 틀린 있다가 나온다', () => {
  const on = onBits([21, 40, 58]);
  assert.deepEqual(on, [1, 5, 6, 8, 10]);
  assert.deepEqual([spots(75), maybeHas(on, 75)], [[11, 10], false]);
  assert.deepEqual([spots(53), maybeHas(on, 53)], [[5, 1], true]);
});

test('21의 비트를 끄면 40까지 없다고 답한다', () => {
  assert.equal(maybeHas(clear(onBits([21, 40, 58]), 21), 40), false);
});

test('원고의 비트 열여섯 칸은 작은 예의 계산과 같다', book, () => {
  const { diagram } = figures().find((f) => f.answers.startsWith('켜진 비트만'));
  const ids = [21, 40, 58];
  assert.deepEqual(diagram.nodes.map((n) => [n.label, n.sub]),
    ownersOf(ids).map((owners, n) => [`${n}번`, owners.join(', ') || '꺼짐']));
  const marked = (state) => Object.keys(diagram.states.find((s) => s.id === state).nodes).map((id) => Number(id.slice(1)));
  const sorted = (list) => [...list].sort((a, b) => a - b);
  assert.deepEqual(marked('no'), sorted(spots(75)));
  assert.deepEqual(marked('yes'), sorted(spots(53)));
  assert.deepEqual(sorted(marked('erase')), sorted(new Set([...spots(21), ...spots(40)])));
  says(`${onBits(ids).join(', ')}번이 켜져 있습니다`, '75는 11번과 10번', '53은 5번과 1번', '40은 8번과 1번', '58은 10번과 6번');
});

test('원고의 저장 순서 표는 모형의 결과와 같다', book, () => {
  const cases = ['filterThenCrash', 'dbThenCrash', 'filterFull'];
  const rows = rowsOf('필터와 DB 가운데').slice(1);
  const credits = (judge) => cases.map((name) => `${redeliver(name, judge).credits}번`);
  assert.deepEqual(rows, [
    ['필터의 답', ...cases.map((name) => redeliver(name, 'record').answer)],
    ['필터만 믿으면', ...credits('filterOnly')],
    ['DB가 판정하면', ...credits('record')],
  ]);
});

test('원고의 키당 비트 표는 이론식과 같다', book, () => {
  const expected = [['10%', 0.1], ['1%', 0.01], ['0.1%', 0.001], ['0.01%', 0.0001]].map(([label, rate]) =>
    [label, bitsPerKey(rate).toFixed(2), `${hashCount(rate)}개`, `${mib(bitsFor(KEPT, rate))}MiB`]);
  assert.deepEqual(rowsOf('틀릴 확률을 낮추려면'), expected);
  says(`키당 ${bitsPerKey(0.01).toFixed(2)}비트가`, `키당 ${bitsPerKey(0.01).toFixed(2)}비트라면 ${(bitsPerKey(0.01) * Math.LN2).toFixed(1)}이므로 7개`);
  says(`키당 ${bitsPerKey(0.1).toFixed(1)}비트를 더`, `키당 비트 수의 ${Math.LN2.toFixed(2)}배`, `${2 ** 7}분의 1, 약 ${(100 / 2 ** 7).toFixed(1)}%`);
  says(`(${Math.round(bitsFor(1e6, 0.01) / 10_000)}만 비트, 해시 ${hashCount(0.01)}개)`);
});

test('원고의 해시 개수 그림은 이론식과 같다', book, () => {
  const expected = [1, 2, 4, 7, 14, 20].map((k) => [`${k}개`, `${(falseRate(bitsPerKey(0.01), k, 1) * 100).toFixed(1)}%`]);
  assert.deepEqual(rowsOf('키당 비트가 같을 때'), expected);
});

test('날짜별 필터 30개를 모두 물으면 틀릴 확률이 쌓인다', book, () => {
  const each = eachFor(0.01, 30);
  assert.deepEqual(rowsOf('하루 치 필터 30개'), [
    ['30개 모두, 1%씩', `${Math.round(anyOf(0.01, 30) * 100)}%`, `${mib(bitsFor(KEPT, 0.01))}MiB`],
    ['30개 모두, 0.033%씩', '1%', `${mib(bitsFor(KEPT, each))}MiB`],
    ['발생일 하나만, 1%', '1%', `${mib(bitsFor(KEPT, 0.01))}MiB`],
  ]);
  assert.equal((each * 100).toFixed(3), '0.033');
  says(`처음 온 이벤트의 ${Math.round(anyOf(0.01, 30) * 100)}%가`);
  const bits = bitsFor(KEPT, 0.01);
  says(`예상의 두 배를 담고 처음 온 이벤트의 약 ${Math.round(falseRate(bits, 7, KEPT * 2) * 100)}%에`);
});

test('메모리의 크기는 잰 값과 이론식에서 나온다', book, () => {
  const perKey = (SET_MIB_PER_MILLION * MIB) / 1e6;
  const gib = (bytes) => bytes / 1024 ** 3;
  const whole = Math.round(gib(perKey * KEPT));
  const small = mib(bitsFor(KEPT, 0.01));
  says(`${SET_MIB_PER_MILLION.toFixed(1)}MiB였습니다`, `하나에 ${Math.round(perKey)}바이트꼴이니 3억 개면 약 ${whole}GiB`);
  says(`하나에 ${Math.round(SET_BYTES_AFTER_GROWTH)}바이트, 모두 ${Math.round(gib(SET_BYTES_AFTER_GROWTH * KEPT))}GiB`);
  says(`메모리를 ${whole}GiB에서 ${small}MiB로`, `담으면 ${whole}GiB쯤`, `메모리는 ${small}MiB로`, `${small}MiB, 틀릴 확률 1%`, `3억 개면 ${small}MiB`);
  says(`3억 개면 ${gib(KEPT * 16).toFixed(1)}GiB`, `어림해 ${(KEPT * 150) / 1e9}GB`);
});

test('연습 문제와 구성도의 숫자는 조건에서 계산된다', book, () => {
  const man = (n) => `${comma(n / 10_000)}만`;
  const [fresh, again] = [10_000_000, 100_000];
  const wrong = fresh * 0.01;
  says(`1,000만 개 가운데 ${man(wrong)} 개쯤`, `하루 ${man(fresh + again)} 개`, `있다 ${man(wrong + again)}`, `없다 ${man(fresh - wrong)}`);
  says(`${man(wrong + again)} 번 조회`, `${man(fresh + again)} 번 조회`, `‘있다’ ${man(wrong + again)} 번 가운데 ${man(wrong)}은`);
  says(`${comma(10_000 * 0.99)}건`, `${10_000 * 0.01}건, 역시 404`);
  says(`${mib(bitsFor(100_000_000, 0.01))}MiB입니다`, `${Math.round((100_000_000 * 8) / MIB)}MiB입니다`);
  says(`많아야 ${man(1000 * 600 * 2)} 개`, `하루에 ${man(1000 * 86_400)} 개`, `EXPIRE seen:20261227 ${32 * 86_400}`);
});

test('예상보다 많이 넣었을 때의 표는 실습의 값과 같다', book, () => {
  const runs = SEEDS.map((seed) => overfill({ capacity: 1_000_000, rate: 0.01, loads: [1, 2, 4], asks: 200_000, seed }));
  const expected = [1, 2, 4].map((load, i) => {
    const wrong = range(runs.map((r) => Number((r[i].wrong * 100).toFixed(1))));
    return [`${load * 100}만`, `${Math.round(runs[0][i].on * 100)}%`, `${span(wrong)}%`.replace(/^1%$/, '1.0%'), `${(runs[0][i].theory * 100).toFixed(1)}%`];
  });
  assert.deepEqual(outputOf(1), expected);
  assert.deepEqual(runs.flat().map((r) => r.missed), runs.flat().map(() => 0));
  says('넣은 이벤트를 ‘없다’고 답한 일은 없었습니다');
  const [one, two] = [1e6, 2e6].map((keys) => Math.round(onShare(bitsFor(1e6, 0.01), 7, keys) * 100));
  says(`넣으면 ${one}%가 켜집니다`, `${one * 2}%가 되지는`, `꺼져 있던 ${100 - one}%`, `새로 켜져 ${two}%가`);
  says(`0.${one}를 일곱 번 곱하면 ${Math.round((one / 100) ** 7 * 100)}%`, `0.${two}을 일곱 번 곱하면 ${Math.round((two / 100) ** 7 * 100)}%`);
  const COUNTS = { 15: '열다섯', 16: '열여섯', 17: '열일곱' };
  says(`${COUNTS[Math.round(runs[0][1].wrong / runs[0][0].wrong)]} 배쯤`);
});

const PRODUCTS = Array.from({ length: 1000 }, (_, i) => `p-${i}`);
const shop = () => {
  const cache = createCache();
  cache.reserve('shop', PRODUCTS.length, 0.01);
  PRODUCTS.forEach((id) => cache.add('shop', id));
  return { cache, ids: PRODUCTS, inDb: new Set(PRODUCTS) };
};

test('필터가 사라지면 0을 믿는 쪽은 있는 상품을 모두 404로 답한다', () => {
  const state = shop();
  assert.equal(visit({ ...state, ask: 'trustZero' }).wrong404, 0);
  state.cache.evict('shop');
  assert.equal(visit({ ...state, ask: 'trustZero' }).wrong404, PRODUCTS.length);
  assert.deepEqual(visit({ ...state, ask: 'checkKey' }), { db: PRODUCTS.length, wrong404: 0 });
});

test('빈 필터가 새로 생기면 키를 확인해도 틀리고, 다른 이름으로 채우면 틀리지 않는다', () => {
  const state = shop();
  state.cache.evict('shop');
  assert.equal(state.cache.addIfReady('shop', 'p-0'), false);
  assert.equal(visit({ ...state, ask: 'checkKey' }).wrong404, 0);

  state.cache.reserve('shop:next', PRODUCTS.length, 0.01);
  PRODUCTS.forEach((id) => {
    state.cache.addIfReady('shop:next', id);
    assert.equal(visit({ ...state, ids: ['p-999'], ask: 'checkKey' }).wrong404, 0);
  });
  state.cache.rename('shop:next', 'shop');
  assert.equal(visit({ ...state, ask: 'checkKey' }).wrong404, 0);

  state.cache.evict('shop');
  state.cache.add('shop', 'p-0');
  assert.ok(visit({ ...state, ask: 'checkKey' }).wrong404 > 900);
});

test('원고의 SQL은 충돌할 열을 적는다', book, () => {
  const sql = blocks('code').find((c) => c.title.includes('PostgreSQL')).source;
  assert.match(sql, /ON CONFLICT \(event_date, event_id\)\s+DO NOTHING/);
  says('두 열은 모두 NOT NULL입니다');
});

test('방법별로 잃은 이벤트와 기록 조회는 실습의 값과 같다', book, () => {
  const run = (policy) => SEEDS.map((seed) => replay({ done: 900_000, fresh: 100_000, repeats: 1000, rate: 0.01, seed, policy }));
  const expected = [['있다면 버림', 'drop'], ['있다면 기록 확인', 'check'], ['필터 없이 늘 확인', 'record']].map(([label, policy]) => {
    const found = run(policy);
    assert.ok(found.every((r) => r.twice === 0));
    const text = (key) => [...new Set(range(found.map((r) => r[key])).map(comma))].join('~');
    return [label, `${text('lost')}개`, `${text('lookups')}번`];
  });
  assert.deepEqual(outputOf(0), expected);
  const share = Math.min(...run('check').map((r) => (r.lookups - 1000) / r.lookups));
  says(`‘있다’의 ${Math.floor(share * 10) * 10}% 넘게가`, `조회가 ${Math.round((run('check')[0].lookups / 101_000) * 100)}%로`);
});

test('원고의 코드는 실습에서 쓴 코드와 같다', book, () => {
  const source = readFileSync(new URL('./book-code.mjs', import.meta.url), 'utf8').trim();
  assert.ok(blocks('code').some((c) => c.source === source));
});
