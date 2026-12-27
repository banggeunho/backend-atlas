import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { costBreakEven, pageBreakEven, seqScanCost } from './model.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { v19, v18 } = read('observed.json');
const inParallel = read('observed-parallel.json');
const chapter = read('../../content/postgresql/05-scan-choice.json');
const { apart, together } = v19;
const { small, samples, expression, ssd, covering } = apart;
const { situation } = chapter;
const blocks = chapter.sections.flatMap((s) => s.blocks);
const [forced, bySeller] = blocks.filter((b) => b.experiment).map((b) => b.experiment);
const rows = ({ output }) => output.split('\n').slice(1).map((l) => l.split('\t'));
const paragraph = (start) => blocks.find((b) => b.text?.startsWith(start)).text;
const card = (term) => blocks.find((b) => b.card?.term === term).card;
const cells = ({ diagram }) => diagram.rows.map((r) => r.cells.map((c) => c.text ?? c));
const figure = (start) => cells(blocks.find((b) => b.figure?.answers.startsWith(start)).figure);
const n = (value) => Math.round(value).toLocaleString('en-US');
const times = ({ buffers }) => `${n(buffers)}번`;
// 문장에 나온 숫자를 차례대로 모두 견준다. 한 자리 숫자, 코드 안의 숫자, ‘18부터’ 같은 버전은 뺀다.
const numbers = (text) => [...text.replace(/`[^`]*`/g, '').matchAll(/\d[\d,.]*\d(?!부터|까지|의 조회|에서는? )/g)].map(([value]) => value);
const has = (text, ...expected) => assert.deepEqual(numbers(text), expected.map((v) => (typeof v === 'number' ? n(v) : v)));
const near = (value, expected, ratio) => assert.ok(Math.abs(value / expected - 1) <= ratio, `${value}은 ${expected}에서 ${ratio * 100}% 안이어야 함`);
const cell = (plan) => `${times(plan)} ${plan.scan.replace(' Scan', '')}`;
const code = (title) => blocks.find((b) => b.code?.title === title).code.source;
const table = { pages: 12_346, rows: 1_000_000 };
const share = Math.round((small.rows / table.rows) * 100);

// 가(1), 나(2), 대형(9)의 주문을 페이지에 담은 작은 예. 인덱스 순서로 읽을 때 페이지를 옮긴 횟수를 센다.
const visits = (pages) => pages
  .flatMap((sellers, page) => sellers.map((seller) => ({ seller, page })))
  .filter(({ seller }) => seller < 9)
  .toSorted((a, b) => a.seller - b.seller || a.page - b.page)
  .filter(({ page }, i, all) => page !== all[i - 1]?.page).length;

test('작은 예: 흩어지면 여섯 번, 모이면 두 번 간다', () => {
  assert.equal(visits([[1, 2, 9], [1, 2, 9], [1, 2, 9]]), 6);
  assert.equal(visits([[1, 1, 1], [2, 2, 2], [9, 9, 9]]), 2);
});

test('상황의 숫자는 관측값과 같다', () => {
  has(situation.story[2], small.seq.buffers, small.index.buffers);
  assert.deepEqual(situation.facts.slice(1).map((f) => f.value), [`${n(small.rows)}건(${share}%)`, `${times(small.seq)} 접근`, `${times(small.index)} 접근`]);
});

test('첫 출력은 관측한 계획과 같고 예상은 표본의 범위 안이다', () => {
  const source = blocks.find((b) => b.code?.title.startsWith('합계를 내는')).code.source;
  [`actual rows=${small.rows}`, `Removed by Filter: ${small.chosen.removed}`, `shared hit=${small.chosen.buffers}`, 'cost=0.00..24846.00'].forEach((v) => assert.ok(source.includes(v), v));
  assert.equal(small.rows + small.chosen.removed, table.rows);
  const shown = Number(source.match(/ rows=(\d+)\)\n/)[1]);
  samples.forEach(({ expected }) => near(expected, shown, 0.03));
  near(shown, small.rows, 0.03);
});

test('손으로 셈한 비용은 계획에 나온 비용과 같다', () => {
  assert.equal(seqScanCost(table), 24_846);
  assert.ok(small.chosen.plan.includes('cost=0.00..24846.00'));
  has(paragraph('`Seq Scan`은 손으로'), table.pages, '100', '0.01', '0.0025', table.pages, 10_000, 2_500, 24_846);
  has(paragraph('`Index Scan`은 얼마나'), '4.01', 24_846, Math.round(24_846 / 4.01), '0.6');
  const simple = [costBreakEven(table, 4), costBreakEven(table, 1.1), pageBreakEven(table)].map((v) => `${(v * 100).toFixed(1)}%`);
  assert.deepEqual(figure('몇 %부터').map(([, value]) => value), [...simple, '1~2%', '약 33%', '약 17%']);
  has(paragraph('기준에 따라'), table.pages, '1.2', '2.5', '40', '0.6', '1.1', '2.2');
});

test('플래너가 바꾸는 지점은 표본을 바꿔도 원고의 범위 안이다', () => {
  const turns = samples.flatMap((s) => s.turns ?? []);
  assert.ok(turns.length >= 5);
  turns.forEach(({ all, withoutBitmap }) => {
    assert.ok(withoutBitmap > 0.01 && withoutBitmap < 0.02);
    near(all, 0.33, 0.04);
  });
  assert.ok(paragraph('실제 플래너는').includes('1~2%') && paragraph('실제 플래너는').includes('**33%**'));
});

test('중소 판매자의 합계는 두 버전 모두 Seq Scan이 가장 적게 접근한다', () => {
  [apart, v18.apart].forEach((version) => {
    const { chosen, seq, bitmap, index } = version.small;
    assert.equal(chosen.scan, 'Seq Scan');
    assert.ok(seq.buffers < bitmap.buffers && bitmap.buffers < index.buffers);
  });
  assert.deepEqual(rows(forced).map((r) => r[2]), [small.seq, small.bitmap, small.index].map(times));
  const shown = rows(forced).map((r) => Number(r[1].match(/(\d+)만/)[1]) * 1e4 + Number(r[1].match(/(\d)천/)?.[1] ?? 0) * 1e3);
  samples.forEach(({ chosen, cost }) => {
    assert.equal(chosen, 'Seq Scan');
    [cost.seq, cost.bitmap, cost.index].forEach((value, i) => near(value, shown[i], 0.02));
  });
  assert.ok(forced.reading.includes(`약 ${Math.round(small.index.buffers / small.seq.buffers)}배`));
});

test('테이블에 간 횟수는 따로 세었고 거의 주문마다 한 번이다', () => {
  near(apart.visits, small.rows, 0.03);
  has(paragraph('테이블은 12,346장뿐인데'), table.pages, small.index.buffers, apart.visits, small.rows);
  has(paragraph('실제 테이블에는'), '81', '1,000', Math.round(apart.visits / table.pages));
});

test('판매자마다의 표는 관측값과 같고 모여 있으면 덜 접근한다', () => {
  assert.deepEqual(rows(bySeller).map((r) => r.slice(1)), [0, 1, 2, 3, 6].map((i) => [cell(apart.sellers[i]), cell(together.sellers[i])]));
  apart.sellers.forEach((plan, i) => assert.ok(together.sellers[i].buffers < plan.buffers));
  assert.deepEqual(v18.apart.sellers.map((p) => p.buffers), apart.sellers.map((p) => p.buffers));
  assert.ok(bySeller.reading.includes(times(together.sellers[2])));
  has(paragraph('중소 판매자 전체의 합계도'), small.index.buffers, together.small.index.buffers);
  samples.forEach(({ correlation }) => assert.equal(correlation.toFixed(1), '0.1'));
  assert.ok(paragraph('이렇게 컬럼의 순서와').includes('약 0.1입니다'));
});

test('random_page_cost를 낮추면 25%에서 훨씬 많이 접근하는 계획을 고른다', () => {
  assert.equal(Math.round(ssd.share * 100), 25);
  assert.equal(ssd.quarter.scan, 'Index Scan');
  assert.equal(ssd.quarterSmallCache.buffers, ssd.quarterDefault.buffers);
  const on = inParallel.v19.apart.ssd;
  assert.deepEqual([on.quarterDefault.scan, on.quarter.scan], ['Seq Scan', 'Bitmap Heap Scan']);
  has(paragraph('같은 값도 서버의'), on.quarterDefault.buffers, on.quarter.buffers, '1.1');
  has(paragraph('여기저기서 읽는 페이지의 값'), '1.1', '25', ssd.quarterDefault.buffers, '1.1', ssd.quarter.buffers);
});

test('식이 달라도 같은 주문을 찾고, 구간을 찾는지는 Index Cond로 드러난다', () => {
  const { plain, lower, lowerNoSeq, lowerCountNoSeq, indexed } = expression;
  assert.deepEqual([plain, lower, lowerNoSeq, indexed].map((p) => p.answer), Array(4).fill(plain.answer));
  assert.equal(lowerCountNoSeq.answer, '1');
  assert.deepEqual([plain, lower, lowerNoSeq, lowerCountNoSeq, indexed].map((p) => p.plan.includes('Index Cond')), [true, false, false, false, true]);
  assert.deepEqual([lower.scan, lowerNoSeq.scan, lowerCountNoSeq.scan], ['Seq Scan', 'Seq Scan', 'Index Only Scan']);
  assert.ok(lowerNoSeq.plan.includes('Disabled: true'));
  assert.deepEqual([plain.buffers, indexed.buffers], [4, 4]);
  has(paragraph('주문 번호에는'), lower.buffers);
  has(paragraph('계획이 바뀌었다고'), '100', lowerCountNoSeq.buffers);
  assert.ok(paragraph('팀은 인덱스를 강제하지').includes(`${times(lower)}에서 ${plain.buffers}번으로`));
});

test('커버링 인덱스는 테이블에 가지 않고 끝난다', () => {
  assert.equal(covering.small.scan, 'Index Only Scan');
  assert.equal(covering.small.heapFetches, 0);
  has(paragraph('합계가 테이블에'), '30', apart.count.buffers, apart.sellers[0].buffers);
  has(paragraph('금액도 인덱스에'), small.seq.buffers, covering.small.buffers);
  assert.deepEqual(cells(card('커버링 인덱스의 대가').figure)[1], [times(small.seq), times(covering.small)]);
});

test('조회가 표시를 남기는 것은 19부터이고, 새 페이지로 고쳐지면 원래 페이지에는 돌아오지 않는다', () => {
  const { loaded, updated, samePage } = v19.visibility;
  Object.values(v18.visibility).forEach(({ before, after }) => assert.deepEqual(before, after));
  assert.deepEqual([loaded.before.original, updated.before.original, samePage.before.original], [0, 0, 0]);
  assert.deepEqual(updated.after, { original: 0, added: updated.pages - updated.original });
  assert.ok(samePage.after.original / samePage.pages > 0.99);
  [v18, v19].forEach(({ visibility: { again } }) => assert.equal(again.before.original + again.before.added, again.pages));
  assert.deepEqual(figure('표시가 없으면'), ['loaded', 'vacuumed', 'updated', 'samePage', 'again'].map((s) => [v18, v19].map(({ visibility }) => n(visibility[s].second.heapFetches))));
  has(paragraph('표시를 남기는 일은'), loaded.first.heapFetches, loaded.second.heapFetches);
  has(paragraph('그렇다고 19에서'), updated.after.added, updated.original);
  has(paragraph('페이지마다 빈자리를'), samePage.pages, samePage.after.original);
});

test('큰 Seq Scan은 공유 버퍼의 작은 자리만 쓴다', () => {
  assert.equal(apart.leftAfterScan, v18.apart.leftAfterScan);
  assert.ok(apart.leftAfterScan < table.pages / 100);
  assert.equal(inParallel.v19.apart.leftAfterScan, apart.leftAfterScan * 3);
  const text = card('큰 테이블을 훑는 동안의 공유 버퍼').body[1];
  assert.ok(text.includes(`${apart.leftAfterScan}장(${apart.leftAfterScan * 8}KB)`));
  assert.ok(text.includes(`${inParallel.v19.apart.leftAfterScan}장이 남았습니다`));
});

test('맺음의 숫자', () => {
  has(paragraph('접근 횟수로 말할'), small.index.buffers, Math.round(small.index.buffers / small.seq.buffers), table.pages);
  has(paragraph('팀은 인덱스를 강제하지'), small.seq.buffers, expression.lower.buffers);
  has(paragraph('이 장의 예상은'), `${Math.round(small.chosen.expected / 1e4)}`, small.rows);
});

test('본문이 되풀이해 말하는 어림은 관측값에서 나온다', () => {
  assert.ok(chapter.predict.question.includes(`${share}%`));
  assert.ok(chapter.predict.options.some((o) => o.text.startsWith(`${share}%만`)));
  assert.ok(forced.reading.includes(`앞에서 본 ${n(seqScanCost(table))}에`));
  assert.ok(paragraph('`Seq Scan`은 테이블을').includes(`${Math.floor((table.rows - small.rows) / 10_000)}만 건을 읽고`));
  ['실제 테이블에는', '페이지의 행을'].forEach((start) => assert.ok(paragraph(start).includes(`${Math.round(table.rows / table.pages)}건쯤`)));
  assert.ok(paragraph('그런데 배치가').includes(`${Math.round(v19.visibility.updated.first.heapFetches / 100_000) * 10}만쯤`));
});

test('병렬 쿼리를 켜도 전체 합계의 결론은 같고, 출력은 프로세스 하나의 몫을 보인다', () => {
  const { chosen, seq, bitmap, index } = inParallel.v19.apart.small;
  [inParallel.v19, inParallel.v18].forEach(({ apart: { small: on } }) => {
    assert.ok(on.chosen.plan.includes('Parallel Seq Scan') && on.chosen.plan.includes('Workers Launched: 2'));
    assert.equal(on.chosen.buffers, small.seq.buffers);
    assert.ok(on.seq.buffers < on.bitmap.buffers && on.bitmap.buffers < on.index.buffers);
  });
  assert.ok(chapter.situation.story[1].includes('병렬 쿼리를 꺼'));
  const shown = code('기본 설정에서 같은 합계의 출력');
  ['cost=0.00..17554.33', `rows=${chosen.expected}`, 'actual rows=177232', `Removed by Filter: ${chosen.removed}`].forEach((v) => assert.ok(shown.includes(v), v));
  // hit과 read의 비율은 실행마다 다르므로 합만 견준다.
  const [, hit, readIn] = shown.match(/hit=(\d+) read=(\d+)/).map(Number);
  assert.equal(hit + readIn, chosen.buffers);
  assert.ok(chosen.plan.includes('cost=0.00..17554.33') && chosen.plan.includes('actual rows=177232.00 loops=3'));
  assert.equal(177_232 * 3, small.rows);
  has(paragraph('`loops=3`은'), 177_232, small.rows);
  has(paragraph('`Buffers`는 셋을'), seq.buffers, index.buffers);
});

test('병렬 쿼리를 켜면 Seq Scan으로 더 일찍 바꾸고 30%에서는 두 테이블 모두 훑는다', () => {
  const { apart: on, together: grouped } = inParallel.v19;
  on.samples.flatMap((s) => s.turns ?? []).forEach(({ all, withoutBitmap }) => {
    near(all, 0.17, 0.05);
    assert.ok(withoutBitmap > 0.01 && withoutBitmap < 0.02);
  });
  has(paragraph('병렬 쿼리를 켜면 약'), '17');
  const [first, others] = [[on.sellers[0], grouped.sellers[0]], [[on, apart], [grouped, together]]];
  first.forEach(({ scan, buffers }) => assert.deepEqual([scan, buffers], ['Seq Scan', table.pages]));
  others.forEach(([a, b]) => assert.deepEqual(a.sellers.slice(1).map(cell), b.sellers.slice(1).map(cell)));
  has(paragraph('병렬 쿼리를 켜면 30%'), '30', table.pages, together.sellers[0].buffers, '12');
});
