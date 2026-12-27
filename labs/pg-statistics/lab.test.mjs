import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { analyzeThreshold, estimateEqual, independent, steps } from './estimate.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { before, moved, after, together, prepared, oneDay } = read('observed.json');
const inParallel = read('observed-parallel.json');
const chapter = read('../../content/postgresql/06-statistics.json');
const { situation, animation } = chapter;
const blocks = chapter.sections.flatMap((s) => s.blocks);
const paragraph = (start) => blocks.find((b) => b.text?.startsWith(start)).text;
const code = (title) => blocks.find((b) => b.code?.title === title).code.source;
const card = (term) => blocks.find((b) => b.card?.term === term).card;
const figure = (start) => blocks.find((b) => b.figure?.answers.startsWith(start)).figure;
const cells = ({ diagram }) => diagram.rows.map((r) => r.cells.map((c) => c.text ?? c));
const [afterMove, kinds] = blocks.filter((b) => b.experiment).map((b) => b.experiment);
const rows = ({ output }) => output.split('\n').slice(1).map((l) => l.split('\t'));
const n = (value) => Math.round(value).toLocaleString('en-US');
const times = (value) => `${n(value)}번`;
// 문장에 나온 숫자를 차례대로 모두 읽는다. 한 자리 숫자와 코드 안의 숫자는 뺀다.
const numbers = (text) => [...text.replace(/`[^`]*`/g, '').matchAll(/\d[\d,.]*\d/g)].map(([value]) => Number(value.replaceAll(',', '')));
const has = (text, ...expected) => assert.deepEqual(numbers(text), expected);
// 통계는 표본으로 만들어 실행할 때마다 달라지므로 10% 안에서 견준다.
const close = (value, expected, within = 0.1) => assert.ok(Math.abs(value / expected - 1) <= within, `${value} ≉ ${expected}`);
const near = (text, ...expected) => {
  const found = numbers(text);
  assert.equal(found.length, expected.length, `${found}`);
  found.forEach((value, i) => close(value, expected[i]));
};
const onOrders = ({ revenue }) => revenue.steps.find((s) => s.on === 'orders');
const join = ({ revenue }) => revenue.steps.find((s) => ['Nested Loop', 'Hash Join'].includes(s.name));
const [fresh] = after;
const estimated = onOrders(moved).expected;
const ratio = moved.revenue.buffers / fresh.revenue.buffers;
const { values, shares, distinct } = before.stats;
const common = shares.reduce((a, b) => a + b, 0);
const share8 = ({ stats }) => stats.shares[stats.values.indexOf(8)] * 100;

test('손으로 따라간 표본의 셈과 같다', () => {
  const sample = { rows: 1000, common: new Map([[1, 0.5], [2, 0.3]]), distinct: 4 };
  assert.deepEqual([1, 2, 3, 9].map((seller) => estimateEqual(sample, seller)), [500, 300, 100, 100]);
});

test('계획의 줄에서 예상 행과 실제 행을 읽는다', () => {
  const plan = '  ->  Index Only Scan using i on orders o  (cost=0.43..213.25 rows=577 width=8) (actual rows=90000.00 loops=1)';
  assert.deepEqual(steps(plan), [{ name: 'Index Only Scan', on: 'orders', expected: 577, actual: 90000, loops: 1 }]);
});

test('상황과 맺음의 숫자는 관측값과 같다', () => {
  assert.equal(moved.rows, 90_000);
  assert.equal(moved.items, 180_000);
  has(situation.story[0], 18);
  has(situation.story[1], moved.revenue.buffers);
  near(situation.story[2], estimated);
  const [, guess, visits, later] = situation.facts.map((f) => f.value);
  near(guess, estimated);
  has(visits, moved.revenue.buffers);
  has(later, fresh.revenue.buffers);
  has(paragraph('팀은 세 가지를'), moved.revenue.buffers, fresh.revenue.buffers);
  assert.equal(Math.floor(moved.revenue.buffers / 10_000), 27);
  assert.ok(chapter.symptom.includes('27만 번'));
});

test('옮기기 전에도 옮긴 직후에도 주문마다 항목을 하나씩 찾는 계획이다', () => {
  assert.deepEqual([before, moved].map((run) => join(run).name), ['Nested Loop', 'Nested Loop']);
  assert.equal(onOrders(before).actual, 0);
  assert.ok(onOrders(before).expected > 100 && onOrders(before).expected < 1000);
  const [, late, renewed] = animation.states;
  near(late.nodes.e.sub, estimated);
  near(late.captions[2], estimated);
  near(renewed.nodes.e.sub, onOrders(fresh).expected);
  near(renewed.captions[2], onOrders(fresh).expected);
  near(renewed.nodes.s.sub, share8(fresh));
});

test('첫 출력은 관측한 계획과 같다', () => {
  const [items] = moved.revenue.steps.filter((s) => s.on === 'order_item');
  const plan = code('행의 수만 남기고 설명을 단 출력').replace(/seller_id = 8/, '');
  near(plan, join(moved).expected, 180_000, moved.revenue.buffers, estimated, 90_000);
  assert.ok(plan.includes(`shared hit=${moved.revenue.buffers}`));
  assert.deepEqual([onOrders(moved).name, items.name, items.expected, items.actual, items.loops], ['Index Only Scan', 'Index Scan', 2, 2, 90_000]);
  near(paragraph('1은'), estimated, 90_000 / estimated, estimated);
  near(paragraph(`${n(estimated)}번만`), estimated, 27, estimated);
});

test('옮긴 직후의 예상은 옮기기 전 통계의 나머지 몫이다', () => {
  assert.ok(!values.includes(8));
  const frequent = new Map(values.map((value, i) => [value, shares[i]]));
  assert.ok(Math.abs(estimateEqual({ rows: 1_090_000, common: frequent, distinct }, 8) - estimated) <= 2);
  const rest = distinct - values.length;
  has(paragraph('실제 통계도'), values.length, Number((common * 100).toFixed(1)), distinct, Number((100 - common * 100).toFixed(1)), rest, Number(((1 - common) * 100 / rest).toFixed(4)));
  near(paragraph('여기에 전체'), 109, 109, (1 - common) * 100 / rest, estimated);
});

test('ANALYZE 뒤에는 늘 조인 방법이 바뀌고 접근이 준다', () => {
  assert.ok(after.every((run) => join(run).name === 'Hash Join' && run.revenue.buffers === fresh.revenue.buffers));
  assert.ok(after.every((run) => Math.abs(onOrders(run).expected / 90_000 - 1) < 0.1));
  near(paragraph('팀은 옮긴 두'), share8(fresh), onOrders(fresh).expected);
  const table = rows(afterMove);
  [moved, fresh].forEach((run, i) => {
    near(table[i][1], onOrders(run).expected);
    assert.deepEqual(table[i].slice(2), [join(run).name, times(run.revenue.buffers)]);
  });
  assert.ok(afterMove.reading.includes(`약 ${Math.round(ratio)}분의 1`));
});

test('접근은 인덱스에 몰려 있고 본 테이블 페이지는 적다', () => {
  const { index, table } = moved.visits;
  assert.ok(index >= 90_000 * 3 && index < 90_000 * 3.1);
  assert.ok(index / (index + table) > 0.99);
  has(paragraph('접근이 '), Math.round(ratio), 27, moved.itemPages, moved.allItemPages);
  assert.deepEqual(cells(figure('두 방법은')).slice(1), [[times(index), '없음'], [`${n(moved.itemPages)}장`, `${n(moved.allItemPages)}장`]]);
});

test('한 테이블 합계는 예상이 틀려도 결과가 같다', () => {
  assert.ok(after.every((run) => run.oneTable.buffers === moved.oneTable.buffers));
  near(paragraph('그래도 통계를'), estimated, moved.oneTable.buffers);
  assert.ok(paragraph('그래도 통계를').includes(times(moved.oneTable.buffers)));
});

test('9만 건은 자동 통계 갱신 기준에 못 미친다', () => {
  assert.ok(moved.rows < analyzeThreshold(1_000_000) && moved.items < analyzeThreshold(2_000_000));
  assert.ok(moved.rows + 10_000 < analyzeThreshold(1_000_000) && moved.rows + 10_051 > analyzeThreshold(1_000_000));
  has(paragraph('기준은 마지막'), analyzeThreshold(1_000_000) - moved.rows);
  has(paragraph('기다리면'), 50, 0.1, 100, analyzeThreshold(1_000_000));
});

test('곱한 예상은 실제보다 약 50배 적고 표본을 늘려도 그대로다', () => {
  const product = independent(1_000_000, 1 / 100, 1 / 50);
  assert.equal(product, 200);
  assert.equal(Math.round(together.actual.both / product), 50);
  assert.equal(together.actual.none, 0);
  [...together.separate, ...together.largerSample].forEach(({ both }) => close(both, product, 0.3));
  has(paragraph('예상이 틀린 쿼리를'), product, together.actual.both);
  has(paragraph('실제 데이터는'), 100, 100, 50, 1_000_000, 100, 50, product, together.actual.both, 50, product);
  has(kinds.setup, together.actual.both);
  assert.ok(figure('두 조건을').diagram.states[1].nodes.r.sub.includes(n(together.actual.both)));
});

test('확장 통계의 표는 관측값의 어림이고 없는 짝은 mcv만 맞춘다', () => {
  const about = { '약 200건': 200, '약 1만 건': 10_000, '1건': 1 };
  const runs = [together.separate, together.dependencies, together.mcv, together.kindsTogether];
  rows(kinds).forEach(([, both, none], i) => runs[i].forEach((run) => {
    close(run.both, about[both], 0.3);
    close(run.none, about[none], 0.3);
  }));
});

test('날짜로 바꾼 조건은 정해 둔 0.5%로 셈하고 범위는 구간으로 셈한다', () => {
  assert.equal(oneDay.cast.usesIndex, false);
  assert.equal(oneDay.range.usesIndex, true);
  close(oneDay.cast.expected, 1_000_000 * 0.005, 0.1);
  near(paragraph('컬럼에 함수가 붙은'), 0.5, oneDay.cast.expected, oneDay.actual, oneDay.range.expected);
});

test('일곱 번 모두 custom plan이고 generic plan은 부분 인덱스를 쓰지 못한다', () => {
  assert.equal(prepared.counts.trim(), '0|7');
  assert.equal(prepared.generic.name, 'Seq Scan');
  const [first, ...rest] = prepared.custom.map((plan) => plan.buffers);
  assert.ok(rest.every((value) => value === first));
  const { body, figure: picture } = card('준비된 문장과 부분 인덱스');
  has(body[2], first, prepared.generic.buffers);
  assert.deepEqual(cells(picture).at(-1), [times(first), times(prepared.generic.buffers)]);
});

test('표본의 크기는 한도의 300배다', () => {
  const inTenThousands = (target) => `${(target * 300) / 10_000}만 행`;
  assert.deepEqual(cells(card('표본 늘리기').figure).map((r) => r[1]), [100, 500, 1000].map(inTenThousands));
  assert.ok(paragraph('큰 테이블이라도').includes('**3만 행**'));
  assert.ok(card('표본 늘리기').body[1].includes('15만 행'));
});

test('손으로 하는 셈의 글과 그림은 같은 값이다', () => {
  const sample = { rows: 1000, common: new Map([[1, 0.5], [2, 0.3]]), distinct: 4 };
  const [one, two, three, nine] = [1, 2, 3, 9].map((seller) => estimateEqual(sample, seller));
  assert.deepEqual(cells(figure('표본 열 건에서')).map((r) => r.slice(1)), [['50%', `${one}건`], ['30%', `${two}건`], ['20% ÷ 2', `${three}건`], ['20% ÷ 2', `${nine}건`]]);
  has(paragraph('작은 예로 셈해'), 1000, 10, 50, 30);
  has(paragraph('이제 `seller_id = 1`은'), 1000, 50, one, 20, 10, three);
  has(paragraph('표본에 없던'), nine, 500);
  has(paragraph('작은 예로 봅니다. 상품'), 100, 10, 20, 100, 10, 20);
  assert.equal(independent(100, 0.1, 0.2), 2);
  assert.deepEqual(cells(card('서로 다른 값의 수').figure).map((r) => r[1]), [1e3, 1e4, 1e5].map((kinds) => `${n(1e6 / kinds)}건`));
});

test('병렬 쿼리를 켜도 옮긴 직후는 같고 ANALYZE 뒤에는 여럿이 나눠 한 번 훑는다', () => {
  assert.equal(join(inParallel.moved).name, 'Nested Loop');
  assert.equal(inParallel.moved.revenue.buffers, moved.revenue.buffers);
  assert.equal(inParallel.moved.oneTable.buffers, moved.oneTable.buffers);
  const { buffers } = inParallel.after[0].revenue;
  inParallel.after.forEach(({ revenue }) => {
    assert.ok(['Gather', 'Parallel Hash Join', 'Workers Launched: 2'].every((v) => revenue.plan.includes(v)));
    assert.equal(revenue.buffers, buffers);
  });
  has(paragraph('병렬 쿼리(5장)는'), buffers);
  assert.equal(inParallel.prepared.generic.buffers, prepared.generic.buffers);
});
