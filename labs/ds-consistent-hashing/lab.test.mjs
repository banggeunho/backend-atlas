import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allText, chapter, code, experiments, figure, numbers, rowsOf, textOf } from './chapter.mjs';
import { copiesOf } from './copies.mjs';
import { SEEDS, afterLoss, compare, hotShares, hotTable, overAverage, rendezvous, switchCost } from './experiment.mjs';
import { crc16 } from './hash.mjs';
import { addOwner, byRing, evenOwners } from './placement.mjs';
import { createRing } from './ring.mjs';
import { FIVE, FOUR, HASHES, THREE, THREE_PLUS, UNEVEN, arcsOf, dbReads, heldBy, modMoved, ownerOn, slotOwner } from './toy.mjs';

const percent = ({ mean, min, max }) => [mean, min, max].map((v) => Number((v * 100).toFixed(1)));
const one = (value) => (value * 100).toFixed(1);
const has = (...lines) => { for (const line of lines) assert.ok(allText.includes(line), line); };
const cellsOf = (row) => row.cells.map(textOf);
const stateOf = (diagram, id) => diagram.states.find((s) => s.id === id);

test('CRC16은 Redis Cluster 명세의 확인값과 같다', () => assert.equal(crc16('123456789'), 0x31c3));

test('나머지 연산: 원고의 열 상품 표', () => {
  const { rows } = figure('상품 열 개의 해시를 4와 5로 나눈 나머지');
  assert.deepEqual(rows.map((r) => Number(r.label)), HASHES);
  for (const row of rows) {
    const [before, after] = [Number(row.label) % 4, Number(row.label) % 5];
    assert.deepEqual(cellsOf(row), [`${before}번`, before === after ? `${after}번 그대로` : `${after}번`]);
  }
  assert.equal(rows.filter((r) => cellsOf(r)[1].includes('그대로')).length, 2);
});

test('나머지 연산: 늘리는 폭에 따라 옮겨지는 비율', () => {
  assert.equal(modMoved(4, 5), 0.8);
  assert.equal(modMoved(5, 4), 0.8);
  assert.equal(modMoved(4, 8), 0.5);
  assert.ok(Math.abs(modMoved(10, 11) - 10 / 11) < 1e-9);
  assert.ok(modMoved(12, 13) > 0.9 && modMoved(12, 11) > 0.9);
  const [ten] = [Math.round(modMoved(10, 11) * 100)];
  has(`11분의 10, 약 ${ten}%가 옮겨집니다`, `**${modMoved(4, 5) * 100}%**가 옮겨집니다`, `다시 읽을 것은 ${modMoved(4, 5) * 100}만 개`,
    `네 대로 줄여도 ${modMoved(5, 4) * 100}%`, '90% 넘는 키의 자리가 바뀌어', `키의 ${modMoved(4, 5) * 100}%가 다른 서버로 배정됐고`);
  assert.equal(chapter.predict.options.find((o) => o.correct).text, '절반쯤');
});

test('DB 조회: 트래픽 흐름도와 상황의 수치', () => {
  const diagram = figure('상품 서버, 캐시 서버, DB 사이의 초당 요청 수');
  for (const [id, moved] of [['four', 0], ['mod', 0.8], ['ring', 0.2]]) {
    const reads = Math.round(dbReads(moved));
    const state = stateOf(diagram, id);
    assert.equal(state.edges.b.label, `없는 것 ${reads.toLocaleString('en')}건`);
    assert.ok(state.nodes.c.sub.endsWith(`${Math.round(90 * (1 - moved))}%`));
    if (moved) assert.equal(state.nodes.d.sub, `평소의 ${reads / 1000}배`);
  }
  const facts = Object.fromEntries(chapter.situation.facts.map((f) => [f.label, f.value]));
  assert.equal(facts['캐시 히트율'], '90% → 18%');
  assert.equal(facts['DB 조회'], '초당 1,000 → 8,200건');
  assert.equal(facts['자리가 바뀐 키'], '80%');
  const [before, after, least] = [0, 0.8, 0.2].map((m) => Math.round(dbReads(m)));
  has(`초당 ${before.toLocaleString('en')}건에서 ${after.toLocaleString('en')}건으로`, `DB 조회는 ${least / before}배가 됩니다`);
});

test('고리: 원고의 구간과 상품', () => {
  const diagram = figure('0부터 99까지의 숫자를 이은 고리 위에 놓인 서버와 상품');
  for (const [id, ring] of [['four', FOUR], ['five', FIVE]]) {
    const held = heldBy(ownerOn(ring));
    const arcs = arcsOf(ring);
    for (const [name, hashes] of Object.entries(held)) {
      const node = { ...diagram.nodes.find((n) => n.id === name), ...stateOf(diagram, id).nodes[name] };
      const [range, items] = node.sub.split(': ');
      const [from, to] = numbers(range);
      assert.equal(items, hashes.join(', '));
      assert.equal(to, ring[name][0]);
      assert.equal(((to - from + 100) % 100) + 1, arcs[name]);
    }
  }
  const [four, five] = [ownerOn(FOUR), ownerOn(FIVE)];
  const moved = HASHES.filter((h) => four(h) !== five(h));
  assert.deepEqual(moved, [73, 85]);
  const modulo = HASHES.filter((h) => h % 4 !== h % 5).length;
  has(`10개 중 ${modulo}개`, `10개 중 ${moved.length}개`, `자리가 바뀐 것은 ${moved.join('과 ')}`);
});

test('가상 노드: 구간의 길이 그림', () => {
  const diagram = figure('고리에서 서버마다 맡은 구간의 길이');
  for (const [id, ring] of [['one', UNEVEN], ['three', THREE], ['add', THREE_PLUS]]) {
    assert.deepEqual(Object.fromEntries(stateOf(diagram, id).rows.map((r) => [r.label, r.value])), arcsOf(ring));
  }
  const [uneven, before, after] = [UNEVEN, THREE, THREE_PLUS].map(arcsOf);
  has(`15까지 ${uneven.B}%만 맡고, C는 16부터 60까지 ${uneven.C}%를`,
    `E는 ${['C', 'D', 'B'].map((n) => `${n}에서 ${before[n] - after[n]}`).join(', ')}를 넘겨받습니다`);
  assert.equal(before.A, after.A);
});

test('슬롯: 원고의 표와 옮겨진 상품', () => {
  const diagram = figure('슬롯 스무 개를 서버에 나눠 맡긴 표');
  const tables = diagram.states.map((s) => Object.fromEntries(s.rows.map((r) => {
    const text = cellsOf(r)[0];
    const [from, to] = numbers(text);
    return [r.label, text.includes('~') ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : numbers(text)];
  })));
  diagram.states.forEach((s, i) => {
    const held = heldBy(slotOwner(tables[i]));
    for (const row of s.rows) assert.deepEqual(numbers(cellsOf(row)[1]).sort((a, b) => a - b), held[row.label]);
  });
  const [four, five] = tables.map(slotOwner);
  assert.deepEqual(HASHES.filter((h) => four(h) !== five(h)), [14, 94]);
});

test('슬롯을 더할 때 새 서버로만 옮겨 가고 몫이 고르다', () => {
  const four = evenOwners(4);
  const five = addOwner(four);
  assert.ok(five.every((owner, slot) => owner === four[slot] || owner === 4));
  const held = [0, 1, 2, 3, 4].map((s) => five.filter((o) => o === s).length);
  assert.ok(Math.max(...held) - Math.min(...held) <= 1);
});

test('고리에서 한 대를 더하면 새 서버로만, 빼면 그 서버의 키만 옮겨진다', () => {
  const [four, five] = [byRing(4, 32, 1), byRing(5, 32, 1)];
  for (let i = 0; i < 20_000; i += 1) {
    const [a, b] = [four(`k${i}`), five(`k${i}`)];
    assert.ok(a === b || b === '1-cache-4');
  }
});

test('실험 1: 원고의 표와 해석이 다시 센 값과 같다', () => {
  const result = compare();
  const methods = ['mod', 'ring1', 'ring32', 'ring256', 'slot', 'slotRandom'];
  const rows = rowsOf(experiments[0].output);
  assert.equal(rows.length, methods.length);
  rows.forEach(([, moved, busiest], i) => {
    assert.deepEqual(numbers(moved), percent(result[methods[i]].moved));
    assert.deepEqual(numbers(busiest), percent(result[methods[i]].busiest));
  });
  has(`한 대가 ${Math.round(result.ring1.busiest.max * 100)}%를 맡은 때도`, `256개면 가장 큰 몫이 ${one(result.ring256.busiest.mean)}%로`,
    `이어진 번호에서 ${one(result.slot.busiest.mean)}%로`, `무작위 키에서는 ${one(result.slotRandom.busiest.mean)}%로 나머지 연산과 같았습니다`,
    `${(5 * 256).toLocaleString('en')}개를 정렬해`);
  assert.equal(one(result.slotRandom.busiest.mean), one(result.mod.busiest.mean));
});

test('가상 노드 256개: 서버 수가 늘 때와 한 대가 빠질 때', () => {
  const seeds = SEEDS.slice(0, 30);
  const [five, fifty] = [5, 50].map((servers) => Math.round((overAverage(servers, seeds).mean - 1) * 100));
  has(`다섯 대일 때 평균보다 ${five}%, 쉰 대일 때 ${fifty}% 더`, `256개로 세어 보니 평균 ${one(afterLoss(seeds).mean)}%`);
});

test('실험 2: 인기 키의 표와 해석이 다시 센 값과 같다', () => {
  const result = hotTable();
  const kinds = ['base', 'moreSpots', 'moreServers', 'five', 'perServer'];
  rowsOf(experiments[1].output).forEach(([, keys, requests], i) => {
    assert.deepEqual(numbers(keys), [percent(result[kinds[i]].keys)[0]]);
    assert.deepEqual(numbers(requests), percent(result[kinds[i]].requests));
  });
  has(`두 배로 늘려도 ${one(result.moreServers.requests.mean)}%`, `한 서버에 겹쳐 ${one(result.five.requests.max)}%까지`,
    `하나씩 두면 ${one(result.perServer.requests.mean)}%로`, `5분의 1인 ${70 / 5}%도 받아 ${30 + 70 / 5}%가 됩니다`);
});

test('인기 키의 비율이 작으면 서버를 늘려도 줄어든다', () => {
  const { rows } = figure('인기 키가 받는 요청의 비율과 가장 바쁜 서버의 몫');
  const got = hotShares(rows.map((r) => numbers(r.label)[0] / 100)).map((pair) => pair.map((v) => `${one(v)}%`));
  assert.deepEqual(rows.map(cellsOf), got);
  const [large, small] = [got[0], got.at(-1)];
  has(`몫은 ${small[0]}에서 ${small[1]}가 됩니다`, `다섯 대일 때 ${large[0]}, 열 대일 때 ${large[1]}였습니다`);
  // 초당 10만 건일 때 가장 바쁜 서버가 받는 수와, 한 대의 한도 4만 건·2만 건
  const [five, ten] = large.map((v) => Math.round(numbers(v)[0] * 1000));
  const man = (n) => `${Math.floor(n / 10_000)}만 ${(n % 10_000).toLocaleString('en')}건`;
  has(`${man(five)}이 ${man(ten)}으로`);
  assert.ok(five > 40_000 && ten < 40_000 && 0.3 * 100_000 > 20_000);
});

test('규칙을 바꾸는 것만으로 다섯 대에서 80%쯤 옮겨진다', () => {
  for (const seed of [1, 2, 3]) assert.ok(Math.abs(switchCost(5, seed) - 0.8) < 0.01);
  assert.ok(allText.includes('다시 80%가 옮겨집니다'));
});

test('랑데부 해싱도 새 서버의 몫쯤만 옮기고, 원고의 점수표는 규칙과 맞는다', () => {
  for (const seed of [1, 2, 3]) assert.ok(Math.abs(rendezvous(seed).moved - 0.2) < 0.02);
  const { rows } = figure('상품 두 개에 서버마다 매긴 점수');
  const winner = (column, list) => list.reduce((a, b) => (numbers(cellsOf(b)[column])[0] > numbers(cellsOf(a)[column])[0] ? b : a)).label[0];
  assert.deepEqual([0, 1].map((c) => winner(c, rows.slice(0, 4))), ['C', 'D']);
  assert.deepEqual([0, 1].map((c) => winner(c, rows)), ['C', 'E']);
});

const strip = (source) => source.replace(/^import .*\n/gm, '').replaceAll('export const', 'const');

test('본문의 고리 코드는 실험에 쓴 코드와 같게 동작한다', async () => {
  const { createHash } = await import('node:crypto');
  const make = new Function('createHash', `${strip(code('고리에서 서버 고르기'))}\nreturn createRing;`)(createHash);
  const names = ['a', 'b', 'c'];
  const [mine, book] = [createRing(names, 16), make(names, 16)];
  const counted = byRing(3, 16, 9);
  const same = make(['9-cache-0', '9-cache-1', '9-cache-2'], 16);
  for (let i = 0; i < 2_000; i += 1) {
    assert.equal(book(`k${i}`), mine(`k${i}`));
    assert.equal(same(`k${i}`), counted(`k${i}`));
  }
});

const cache = (entries = {}) => {
  const data = new Map(Object.entries(entries));
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => { data.set(k, v); }, del: async (k) => { data.delete(k); } };
};
const bookReader = (now, old, db) => {
  const asked = [];
  const load = async (key) => { asked.push(key); return db[key] ?? null; };
  const source = `${code('옮기는 동안 두 자리를 보기')}\nreturn { readProduct, forget };`;
  return { asked, ...new Function('pickNew', 'pickOld', 'loadFromDb', source)(() => now, () => old, load) };
};

test('본문의 두 자리 보기: 옛 자리에 있으면 DB에 묻지 않고, 없을 때만 묻는다', async () => {
  const [now, old] = [cache(), cache({ p1: 'kept' })];
  const reader = bookReader(now, old, { p2: 'fresh' });
  assert.equal(await reader.readProduct('p1'), 'kept');
  assert.equal(await reader.readProduct('p1'), 'kept');
  assert.deepEqual(reader.asked, []);
  assert.equal(await reader.readProduct('p2'), 'fresh');
  assert.equal(await reader.readProduct('none'), null);
  assert.deepEqual(reader.asked, ['p2', 'none']);
  assert.equal(now.data.has('none'), false);
  await reader.forget('p1');
  assert.deepEqual([now.data.has('p1'), old.data.has('p1')], [false, false]);
});

const bookHot = (pick, servers) => new Function('pick', 'servers', 'console', `${code('인기 키의 복제본을 서버마다 하나씩 두기')}\nreturn { copiesOf, missing, names, readKey, allKeys, warned: console.lines };`)(pick, servers, { lines: [], warn(...args) { this.lines.push(args); } });

const dead = (get) => ({ get, set: async () => {}, del: async () => {} });

test('본문의 두 자리 보기: 옛 서버가 오류를 내면 DB에서 읽는다', async () => {
  const now = cache();
  const reader = bookReader(now, dead(async () => { throw new Error('ECONNREFUSED'); }), { p1: 'fresh' });
  assert.equal(await reader.readProduct('p1'), 'fresh');
  assert.deepEqual([reader.asked, now.data.get('p1')], [['p1'], 'fresh']);
});

test('본문의 두 자리 보기: 옛 서버가 답하지 않으면 기다리다 DB에서 읽는다', { timeout: 2_000 }, async () => {
  const now = cache();
  const reader = bookReader(now, dead(() => new Promise(() => {})), { p1: 'fresh' });
  const started = performance.now();
  assert.equal(await reader.readProduct('p1'), 'fresh');
  assert.ok(performance.now() - started >= 45);
  assert.deepEqual([reader.asked, now.data.get('p1')], [['p1'], 'fresh']);
  has('50ms 안에 답이 없으면');
});

test('본문의 두 자리 보기: 기다리기를 그만둔 뒤 늦게 난 오류도 처리한다', async () => {
  const late = dead(() => new Promise((_, reject) => { setTimeout(reject, 80, new Error('late')); }));
  const reader = bookReader(cache(), late, { p1: 'fresh' });
  assert.equal(await reader.readProduct('p1'), 'fresh');
  await new Promise((r) => { setTimeout(r, 60); });
});

test('본문의 두 자리 보기: 뺀 서버 대신 새 자리를 돌려주면 옛 자리를 보지 않는다', async () => {
  const now = cache();
  const reader = bookReader(now, now, { p1: 'fresh' });
  const started = performance.now();
  assert.equal(await reader.readProduct('p1'), 'fresh');
  assert.ok(performance.now() - started < 45);
  await reader.forget('p1');
  assert.equal(now.data.has('p1'), false);
});

test('본문의 인기 키 코드: 서버마다 하나씩 두고, 읽는 이름을 모두 지운다', () => {
  const servers = ['A', 'B', 'C', 'D', 'E'];
  const pick = createRing(servers, 256);
  const { copiesOf: bookCopies, names, readKey, allKeys, warned } = bookHot(pick, servers);
  assert.deepEqual(bookCopies('k', pick, servers), copiesOf('k', pick, servers));
  assert.deepEqual(warned, []);
  assert.deepEqual(names.map(pick).sort(), servers);
  assert.deepEqual([readKey('product:1'), allKeys('product:1')], ['product:1', ['product:1']]);
  const read = new Set(Array.from({ length: 500 }, () => readKey('product:58')));
  assert.deepEqual([...read].sort(), [...allKeys('product:58')].sort());
});

test('본문의 인기 키 코드: 복제본을 두지 못한 서버를 알린다', () => {
  const servers = Array.from({ length: 200 }, (_, i) => String(i));
  const { names, missing, warned } = bookHot(createRing(servers, 256), servers);
  assert.ok(missing.length > 0);
  assert.equal(names.length + missing.length, servers.length);
  assert.deepEqual(warned, [['복제본이 없는 서버', missing]]);
});

test('서버 목록의 순서: 고리는 달라지지 않고 나머지 연산은 달라진다', () => {
  const names = ['a', 'b', 'c', 'd'];
  const back = [...names].reverse();
  const [ring, ringBack] = [createRing(names, 64), createRing(back, 64)];
  const byList = (list) => (n) => list[n % list.length];
  for (let i = 0; i < 500; i += 1) assert.equal(ring(`k${i}`), ringBack(`k${i}`));
  assert.notEqual(byList(names)(1), byList(back)(1));
});

test('원고의 이름 고르기 표는 본문의 코드가 고른 결과와 같다', () => {
  const servers = ['A', 'B', 'C', 'D', 'E'];
  const pick = createRing(servers, 256);
  const { names } = bookHot(pick, servers);
  const { rows } = figure('인기 키의 복제본 이름을 고르는 순서');
  for (const row of rows) {
    const name = `product:58:${row.label}`;
    const [server, choice] = cellsOf(row);
    assert.equal(server, pick(name));
    assert.equal(choice, names.includes(name) ? '남김' : `${server}에 이미 있음`);
  }
  assert.equal(rows.filter((r) => cellsOf(r)[1] === '남김').length, names.length);
});

test('연습 문제: 기준을 위에서부터 물으면 사례마다 가장 알맞은 답이 나온다', () => {
  const { rule, cases } = chapter.practice;
  const at = ['잃는 것이 없으면', '하나씩 정해야 하면', '직접 정해야 하면', '그 밖에는'].map((q) => rule.indexOf(q));
  assert.ok(at.every((pos, i) => pos >= 0 && (i === 0 || pos > at[i - 1])));
  const facts = [[/남겨 두는 값이 없/, 'mod'], [/300곳/, 'map'], [/일부를 골라/, 'slot'], [/./, 'ring']];
  for (const { label, conditions, judge } of cases) {
    const [, expected] = facts.find(([pattern]) => conditions.some((c) => pattern.test(c)));
    assert.equal(Object.entries(judge).find(([, j]) => j.fit === 'best')[0], expected, label);
  }
});
