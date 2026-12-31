import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readSteps, spilledShare } from './steps.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const seen = read('observed.json');
const chapter = read('../../content/postgresql/07-joins.json');
const blocks = chapter.sections.map((section) => section.blocks);
const all = blocks.flat();
const n = (value) => Math.round(value).toLocaleString('en-US');
const mb = (pages) => (pages * 8) / 1024;
const text = (index) => blocks[index].filter((b) => b.text).map((b) => b.text).join('\n');
const code = (title) => all.find((b) => b.code?.title.startsWith(title)).code.source;
const card = (term) => all.find((b) => b.card?.term === term).card;
const figure = (start) => [...all, ...all.filter((b) => b.card).map((b) => b.card)].find((b) => b.figure?.answers.startsWith(start)).figure.diagram;
const rows = (index) => blocks[index].find((b) => b.experiment).experiment.output.split('\n').slice(1).map((line) => line.split('\t'));
const step = ({ steps }, name, on) => steps.find((s) => s.name.startsWith(name) && (!on || s.on === on));
const has = (where, ...parts) => parts.forEach((part) => assert.ok(where.includes(part), part));
const near = (actual, wanted, ratio) => assert.ok(Math.abs(actual / wanted - 1) <= ratio, `${actual} / ${wanted}`);
const { hash, hashWide, hashSurprised, sort, ordersOnly, ordersJoined, group, small, older } = seen;
const written = ({ steps }) => steps[0].tempWritten;

test('계획을 단계마다 나눠 읽는다', () => {
  const plan = 'Sort  (cost=1.00..2.00 rows=3 width=4) (actual rows=5.00 loops=1)\n  Sort Method: external merge  Disk: 13328kB\n  Buffers: shared hit=2 read=3, temp read=4 written=5\n  ->  Seq Scan on t  (cost=0.00..1.00 rows=3 width=4) (actual rows=5.00 loops=1)\nPlanning:';
  const [top, scan] = readSteps(plan);
  assert.deepEqual([top.accesses, top.fetched, top.tempWritten, top.diskKB, top.sort], [5, 3, 5, 13328, 'external merge']);
  assert.deepEqual([scan.name, scan.on, scan.expected, scan.actual], ['Seq Scan', 't', 3, 5]);
});

test('상황과 로그의 임시 파일은 관측한 여섯 개와 같다', () => {
  const total = seen.logged.hash.reduce((a, b) => a + b, 0);
  near(total / 1024 ** 2, 60, 0.02);
  near(seen.logged.sort[0] / 1024 ** 2, 13, 0.02);
  assert.deepEqual([...code('매출 합계 한 번').matchAll(/size (\d+)/g)].map(([, size]) => Number(size)), seen.logged.hash);
  assert.equal(seen.logged.hash.reduce((pages, size) => pages + Math.ceil(size / 8192), 0), written(hash['4MB']));
  has(chapter.situation.story[1], '여섯 개, 약 60MB', '13MB', '병렬 쿼리를 꺼');
  const { facts } = chapter.situation;
  has(facts[0].value, '6개', '60MB');
  has(facts[1].value, '1개', '13MB');
  has(facts[2].label + facts[2].value, '병렬 쿼리', '꺼 둠');
  has(chapter.symptom, '60MB');
});

test('실행 계획의 줄마다 관측값과 같다', () => {
  const [join, items] = [step(hash['4MB'], 'Hash Join'), step(hash['4MB'], 'Seq Scan', 'order_item')];
  const inner = hash['4MB'].steps.find((s) => s.name === 'Hash');
  const plan = code('임시 파일에 관한 것만');
  assert.deepEqual([...plan.matchAll(/written=(\d+)/g)].map(([, v]) => Number(v)), [written(hash['4MB']), join.tempWritten, inner.tempWritten]);
  assert.deepEqual([...plan.matchAll(/actual rows=(\d+)/g)].map(([, v]) => Number(v)), [join.actual, items.actual, inner.actual, inner.actual]);
  has(plan, `Batches: ${inner.batches}`, `Memory Usage: ${inner.memoryKB}kB`);
  const own = join.tempWritten - inner.tempWritten;
  has(text(1), `주문 ${n(inner.actual)}건`, '항목 200만 행', `${n(join.actual)}행`, `맨 윗줄의 ${n(join.tempWritten)}`, `${n(inner.tempWritten)}장, 약 ${n(mb(inner.tempWritten))}MB`, `${n(own)}장, 약 ${n(mb(own))}MB`);
  const temp = figure('여러 줄의 계획').states[1].nodes;
  assert.deepEqual([temp.h.sub, temp.j.sub, temp.a.sub], [n(inner.tempWritten), `${n(join.tempWritten)}(안쪽 포함)`, `${n(join.tempWritten)}(그대로)`]);
});

test('조각의 수가 임시 파일의 양을 정한다', () => {
  const whole = written(hash['4MB']) / spilledShare(4);
  near(written(hash['8MB']) / spilledShare(2), whole, 0.01);
  assert.deepEqual(figure('메모리가 조금만').rows.map(({ value }) => value), [1, 2, 4, 8].map((count) => spilledShare(count) * 100));
  const need = (size) => hash[size].steps.find((s) => s.name === 'Hash');
  assert.deepEqual(['4MB', '8MB', '16MB'].map((size) => need(size).batches), [4, 2, 1]);
  const sizes = ['16MB', '8MB', '4MB'].map((size) => (need(size).memoryKB / 1024).toFixed(1));
  has(text(2), `모두 담을 때 ${sizes[0]}MB, 둘로 나누면 ${sizes[1]}MB, 넷으로 나누면 ${sizes[2]}MB`, '60MB에서 40MB로 3분의 1');
  near(mb(written(hash['8MB'])), 40, 0.02);
});

test('예상이 틀리면 조각을 늘려 가며 담는다', () => {
  const inner = hashSurprised.steps.find((s) => s.name === 'Hash');
  assert.deepEqual([inner.batches, inner.plannedBatches], [4, 1]);
  near(inner.expected, 9500, 0.1);
  const { body, figure: { note, diagram } } = card('실행 중에 늘어난 batch');
  has(body.join(), '약 9,500건', '60MB', `**${n(mb(written(hashSurprised)))}MB**`);
  assert.deepEqual(diagram.rows.map(({ cells }) => cells.map((c) => c.text ?? c)), [['약 40만 건', '약 9,500건'], ['4개', '1개'], ['4개', '4개'], ['60MB', `${n(mb(written(hashSurprised)))}MB`]]);
  has(note, `${n(inner.actual)}건`);
  near(hash['4MB'].steps.find((s) => s.name === 'Hash').expected, 400_000, 0.05);
});

test('실험 표의 여섯 줄이 관측값과 같다', () => {
  const hashRow = (size) => { const s = hash[size].steps.find(({ name }) => name === 'Hash'); return ['해시', size, `${(s.memoryKB / 1024).toFixed(1)}MB(batch ${s.batches}개)`, written(hash[size]) ? `${mb(written(hash[size])).toFixed(1)}MB` : '없음']; };
  const sortRow = (size) => { const [s] = sort[size].steps; return ['정렬', size, s.sort === 'quicksort' ? `${(s.memoryKB / 1024).toFixed(1)}MB` : '알 수 없음', s.tempWritten ? `${mb(s.tempWritten).toFixed(1)}MB` : '없음']; };
  assert.deepEqual(rows(3), [...['4MB', '8MB', '16MB'].map(hashRow), ...['4MB', '16MB', '32MB'].map(sortRow)]);
  has(blocks[3].find((b) => b.experiment).experiment.reading, `${(sort['32MB'].steps[0].memoryKB / 1024).toFixed(1)}MB`);
  assert.equal(sort['4MB'].steps[0].sort, 'external merge');
});

test('GROUP BY의 임시 파일은 서로 다른 값의 수에서 나온다', () => {
  const [four, sixtyFour] = ['4MB', '64MB'].map((size) => group[size].steps[0]);
  assert.equal(sixtyFour.tempWritten, 0);
  const { body, figure: { diagram } } = card('GROUP BY의 임시 파일');
  has(body[1], '86만 개', `**${n(four.diskKB / 1024)}MB**`);
  assert.equal(seen.groupIndexed.steps[0].name, 'GroupAggregate');
  assert.equal(written(seen.groupIndexed), 0);
  has(body[1], `\`temp written\`은 ${n(mb(four.tempWritten))}MB`);
  assert.equal(Math.round(four.actual / 1e4), 86);
  assert.deepEqual(diagram.rows.map(({ cells }) => cells.map((c) => c.text ?? c)), [[four, sixtyFour].map((s) => `${(s.memoryKB / 1024).toFixed(1)}MB`), [`${n(four.diskKB / 1024)}MB`, '없음']]);
});

test('예상 행 수가 두 버전에서 모두 조인 방법을 바꾼다', () => {
  [seen, older].forEach(({ wrong, right }) => {
    assert.ok(wrong.chosen.every(({ method, expected }) => method === 'Nested Loop' && expected > 140 && expected < 270));
    assert.ok(right.chosen.every(({ method, expected }) => method === 'Hash Join' && expected > 7500 && expected < 12500));
  });
  has(text(4), '**약 200개**', '약 1만 개');
  const costs = [seen.wrong.nested, seen.wrong.hash, seen.right.nested, seen.right.hash].map(({ steps }) => steps[0].cost);
  const { states } = figure('예상 행 수가 바뀌면');
  states.flatMap(({ rows: bars }) => bars).forEach(({ value, display }, i) => { near(costs[i], value, 0.15); assert.equal(display, `약 ${n(value)}`); });
});

test('Nested Loop의 계획과 접근을 인덱스와 테이블로 나눈 값이 맞는다', () => {
  const plan = code('예상이 틀렸을 때의 계획');
  const [, join, product, , inner] = seen.wrong.picked.steps;
  const expected = [...plan.matchAll(/\(rows=(\d+)\)/g)].map(([, v]) => Number(v));
  [join, product].forEach((s, i) => assert.equal(expected[i], s.expected));
  assert.equal(expected[2], inner.expected);
  assert.deepEqual([...plan.matchAll(/actual rows=([\d.]+) loops=(\d+)/g)].map(([, a, l]) => [Number(a), Number(l)]), [join, product, inner].map((s) => [s.actual, s.loops]));
  const buffers = (source) => source.match(/Buffers: shared hit=(\d+)\s+read=(\d+)/).slice(1).map(Number);
  const [hit, fetched] = buffers(plan);
  assert.deepEqual([hit, fetched], [inner.accesses - inner.fetched, inner.fetched]);
  const { nested, hash: scanned } = small;
  assert.equal(nested.steps[0].accesses, seen.wrong.nested.steps[0].accesses);
  near(small.touched.nested.index, inner.loops * 3, 0.001);
  near(small.touched.nested.table + small.touched.nested.index, inner.accesses, 0.001);
  near(older.touched.nested.index, small.touched.nested.index, 0.001);
  near(older.touched.nested.table, small.touched.nested.table, 0.001);
  has(text(4), `상품이 ${n(inner.loops)}개라 ${n(inner.loops)}번`, `${n(nested.steps[0].accesses)}번으로 hash join의 ${n(scanned.steps[0].accesses)}번`, `더하면 ${n(inner.accesses)}번이고, 그 가운데 약 3만 번`, `${n(nested.steps[0].accesses - inner.accesses)}번은 상품을 고르는`, `${(nested.steps[0].accesses / scanned.steps[0].accesses).toFixed(1)}배`, '세 장씩');
});

test('공유 버퍼가 작을 때 가져온 페이지는 두 버전에서 같은 비율이다', () => {
  const [nested, scan] = [small.nested, small.hash].map(({ steps }) => steps[0]);
  assert.deepEqual(rows(4).map((row) => row.slice(0, 2)), [['Nested Loop', `${n(nested.accesses)}번`], ['Hash Join', `${n(scan.accesses)}번`]]);
  assert.deepEqual(rows(4).map((row) => row[2]), [`약 ${n(Math.round(nested.fetched / 100) * 100)}장`, `${n(scan.fetched)}장`]);
  [small, older].forEach((run) => assert.equal((run.nested.steps[0].fetched / run.hash.steps[0].fetched).toFixed(2), '1.35'));
  const { setup, reading } = blocks[4].find((b) => b.experiment).experiment;
  has(setup, `${n(mb(small.touched.hash.table))}MB`, '공유 버퍼는 16MB');
  has(reading, '**1.35배**');
});

test('행과 컬럼을 줄인 만큼 접근과 임시 파일이 준다', () => {
  has(text(6), `${n(mb(written(hashWide['4MB'])))}MB가 되고`, `${n(mb(written(hashWide['16MB'])))}MB가 남`, `${n(seen.joinFirst.steps[0].accesses)}번`, '**약 490번**');
  near(seen.reduceFirst.steps[0].accesses, 490, 0.02);
  const [top, join] = ordersJoined['4MB'].steps;
  has(text(6), `${mb(written(ordersOnly['4MB'])).toFixed(1)}MB`, `**${n(mb(top.tempWritten))}MB**`, `정렬이 ${n(mb(top.tempWritten - join.tempWritten))}MB`, `해시가 ${n(mb(join.tempWritten))}MB`);
  assert.equal(n(ordersOnly['4MB'].steps[0].actual / 1e4), '12');
  near(ordersJoined['4MB'].steps[0].actual / ordersOnly['4MB'].steps[0].actual, 2, 0.01);
  const cells = figure('ORM은').rows.map((row) => row.cells[1].text ?? row.cells[1]);
  assert.deepEqual(cells, [20 + seen.listItems, 20 + seen.listItems, seen.listItems, seen.listItems].map((count) => `${count}행`));
});

test('본문의 계산이 맞다', () => {
  assert.equal(4 * 2 * 100, 800);
  has(text(5), '최대 800MB', `**${(64 * 2 * 100) / 1000}GB**`);
  assert.ok(3 * 5 < 100 && 50 * 5 === 250 && 100 / 5 === 20);
  assert.equal(20 + 20 * 10 + 20 * 15, 520);
  assert.equal(20 * 10 * 15, 3000);
  has(card('병렬 쿼리의 메모리').body[1], `${16 * 3}MB`);
});

test('병렬 쿼리를 켜면 매출 합계만 나눠 맡고 나머지는 작업자 없이 그대로 쓴다', () => {
  [seen, older.spills].forEach(({ parallel }) => {
    const shared = step(parallel.hash, 'Parallel Hash');
    assert.ok(shared && parallel.hash.steps.some((s) => s.name === 'Gather'));
    assert.equal(parallel.hash.steps.find((s) => s.name === 'Parallel Hash').batches, 1);
    assert.equal(written(parallel.hash), 0);
    [parallel.sort, parallel.wide].forEach(({ plan }) => assert.doesNotMatch(plan, /Gather|Workers/));
    assert.equal(parallel.sort.steps[0].diskKB, sort['4MB'].steps[0].diskKB);
    assert.equal(written(parallel.wide), written(hashWide['4MB']));
  });
  has(text(3), `${3 * 2 * 4}MB까지`, `각각 ${n(sort['4MB'].steps[0].diskKB / 1024)}MB와 **${n(mb(written(hashWide['4MB'])))}MB**`);
});

test('임시 파일은 18과 19가 같다', () => {
  const pages = ({ hash: h, hashWide: w, sort: s, hashSurprised: x, ordersJoined: j }) => [h, w, s, j].flatMap(Object.values).concat(x).map(written);
  assert.deepEqual(pages(older.spills), pages(seen));
});

test('팀이 고른 크기는 재 본 크기 가운데 임시 파일이 처음 없어진 것이다', () => {
  const first = (runs) => Object.keys(runs).find((size) => written(runs[size]) === 0);
  has(text(7), `매출 합계에만 \`SET LOCAL work_mem\`으로 ${first(hash)}를`, '60MB에서 0', `16MB에서는 임시 파일을 썼고 ${first(sort)}에서는 메모리에서 끝났습니다`);
  has(code('이 조회에만'), `work_mem = '${first(hash)}'`);
  has(text(5), `해시가 ${first(hash)}에서 끝났으니`);
  has(blocks[3].find((b) => b.experiment).experiment.reading, `${first(hash)}에서 해시는 끝났고 정렬은 넘쳤`);
});

test('random_page_cost를 낮추면 예상이 맞아도 Nested Loop이다', () => {
  [seen, older].forEach(({ right }) => assert.ok(step(right.cheapRandom, 'Nested Loop')));
  has(text(4), '**1.1로 낮추면**');
});

test('여러 자리에 되풀이해 적은 관측값이 모두 같다', () => {
  const raw = readFileSync(new URL('../../content/postgresql/07-joins.json', import.meta.url), 'utf8');
  const places = [
    [n(written(hash['4MB'])), 4],
    [n(hash['4MB'].steps.find((s) => s.name === 'Hash').actual), 2],
    [n(seen.wrong.picked.steps[2].actual), 5],
    [String(seen.wrong.picked.steps[4].actual), 2],
    [`${n(mb(written(hash['4MB']) - hash['4MB'].steps.find((s) => s.name === 'Hash').tempWritten))}MB`, 1],
    [`${Math.round(mb(written(hash['4MB'])) / 10) * 10}MB`, 9],
    [`${n(sort['4MB'].steps[0].diskKB / 1024)}MB`, 5],
    [`${seen.listItems}개`, 1],
    [`${1 + 20}번`, 1],
    [`${20 * 10 * 15 / 1000},000행`, 2],
    [`20 + ${20 * 10} + ${20 * 15}`, 1],
    [`${n(mb(written(hashWide['4MB'])))}MB`, 2],
    [`${(seen.wrong.nested.steps[0].accesses / seen.wrong.hash.steps[0].accesses).toFixed(1)}배`, 2],
  ];
  places.forEach(([value, count]) => assert.equal(raw.split(new RegExp(`(?<![\\d,.])${value.replace(/[.+]/g, '\\$&')}`)).length - 1, count, value));
});
