import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readPlan } from './plan.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { orders, table, timeOnly, timeFirst, sellerFirst, partial, skipScan } = read('observed.json');
const chapter = read('../../content/postgresql/04-index-order.json');
const blocks = chapter.sections.flatMap((s) => s.blocks);
const { situation } = chapter;
const [byOrder, byOffset] = blocks.filter((b) => b.experiment).map((b) => b.experiment);
const rows = ({ output }) => output.split('\n').slice(1).map((l) => l.split('\t'));
const paragraph = (start) => blocks.find((b) => b.text?.startsWith(start)).text;
const code = (title) => blocks.find((b) => b.code?.title === title).code.source;
const card = (term) => blocks.find((b) => b.card?.term === term).card;
const figure = (start) => blocks.find((b) => b.figure?.answers.startsWith(start)).figure;
const cells = ({ diagram }) => diagram.rows.map((r) => r.cells.map((c) => c.text ?? c));
const n = (value) => value.toLocaleString('en-US');
const times = (value) => `${n(value)}번`;
const touched = ({ scanned, removed }) => scanned + removed;
// 문장에 나온 숫자를 차례대로 모두 견준다. 한 자리 숫자, 코드 안의 숫자, ‘18부터’ 같은 버전은 뺀다.
const numbers = (text) => [...text.replace(/`[^`]*`/g, '').matchAll(/\d[\d,.]*\d(?!부터|까지)/g)].map(([value]) => value);
const has = (text, ...expected) => assert.deepEqual(numbers(text), expected.map((v) => (typeof v === 'number' ? n(v) : v)));
const SELLERS = ['tiny', 'small', 'one', 'large', 'largest'];
const { first, visits, height, leaves } = timeFirst;
const leavesOfSmall = timeFirst.indexPages.small.leaves;
const { offset1000, offset100000, offset100000Forced, after, afterWithOr, afterWithOrBound, seen } = sellerFirst;

test('계획의 글에서 고른 단계와 숫자를 읽는다', () => {
  const plan = 'Limit (actual rows=20.00 loops=1)\n  Buffers: shared hit=3 read=4\n  ->  Index Scan Backward using i on orders (actual rows=20.00 loops=1)\n        Rows Removed by Filter: 5\n        Index Searches: 1';
  const { scan, buffers, scanned, removed, searches } = readPlan(plan);
  assert.deepEqual([scan, buffers, scanned, removed, searches], ['Index Scan Backward', 7, 20, 5, 1]);
  assert.equal(readPlan('Seq Scan on orders (actual rows=1.00 loops=1)\n  Buffers: shared read=9').buffers, 9);
});

test('상황과 맺음의 숫자는 관측값과 같다', () => {
  assert.deepEqual(situation.facts.map((f) => numbers(f.value)), [['100'], [n(first.tiny.buffers)], [], [n(offset100000.buffers)]]);
  assert.ok(situation.facts[2].value.includes(times(first.large.buffers)));
  has(paragraph('팀은 판매자를 앞에 둔'), first.tiny.buffers, sellerFirst.first.tiny.buffers, '5,001');
  assert.ok(paragraph('팀은 판매자를 앞에 둔').includes(`5,001번째를 ${after.buffers}번`));
});

test('첫 출력과 그 설명은 관측값과 같다', () => {
  const { small } = first;
  const plan = code('읽을 줄만 남기고 설명을 단 출력');
  [`actual rows=${small.scanned}`, `Removed by Filter: ${small.removed}`, `shared hit=${small.buffers}`].forEach((v) => assert.ok(plan.includes(v), v));
  assert.ok(timeFirst.firstRun > small.buffers);
  has(paragraph('231번은 같은 연결'), small.buffers, timeFirst.firstRun);
  assert.equal(visits.small.table, touched(small));
  assert.equal(visits.small.table + visits.small.index, small.buffers);
  has(paragraph('그런데 수가'), '21', '21', small.buffers, visits.small.table, visits.small.index);
});

test('시각이 앞이면 주문이 적은 판매자일수록 많이 접근한다', () => {
  const time = SELLERS.map((s) => first[s].buffers);
  assert.deepEqual(time, time.toSorted((a, b) => b - a));
  assert.ok(SELLERS.every((s) => sellerFirst.first[s].buffers <= 24));
  assert.deepEqual(rows(byOrder), SELLERS.map((s) => [`${n(orders[s])}건`, times(first[s].buffers), times(sellerFirst.first[s].buffers)]));
  assert.deepEqual([timeFirst, sellerFirst].map((i) => Math.round((i.pages * 8) / 1024)), [39, 39]);
  assert.ok(byOrder.setup.includes('약 39MB'));
});

test('잎의 수는 조회가 읽어 들인 페이지를 센 값이고 접근 횟수, 계산과 맞는다', () => {
  const sum = ({ leaves: read, upper }) => read + upper;
  assert.deepEqual([timeFirst.indexPages.tiny, timeFirst.indexPages.small, sellerFirst.indexPages.small].map(sum), [visits.tiny, visits.small, sellerFirst.visits.small].map((v) => v.index));
  assert.equal(timeFirst.indexPages.tiny.leaves, leaves);
  const passed = touched(timeOnly.first.small);
  assert.ok(Math.abs(leavesOfSmall - passed / (1e6 / leaves)) <= 2);
  const text = paragraph('1500번 판매자의');
  ['1,900건', `**${leavesOfSmall}장**`, `위쪽이 ${timeFirst.indexPages.small.upper}장`].forEach((v) => assert.ok(text.includes(v), v));
  assert.equal(Math.round(1e6 / orders.small / 100), 19);
  assert.equal(visits.tiny.index, leaves + height - 1);
  has(paragraph('주문이 모두 12건'), orders.tiny, '20', leaves);
  assert.ok(paragraph('지나간 항목은').includes(`${n(timeOnly.first.small.removed)}건`));
});

test('첫 화면의 그림은 나눠 센 값이다', () => {
  const { diagram } = figure('231번은');
  const parts = ({ indexPages: { small } }) => [`${small.upper}번`, `${small.leaves}번`];
  const sub = Object.fromEntries(diagram.nodes.map((node) => [node.id, node.sub]));
  assert.deepEqual([sub.u, sub.l, sub.t], [...parts(timeFirst), `${visits.small.table}번`]);
  const [time, seller] = diagram.states;
  assert.ok(time.note.includes(`모두 ${first.small.buffers}번`));
  assert.ok(seller.note.includes(`모두 ${sellerFirst.first.small.buffers}번`));
  assert.equal(seller.nodes.l.sub, parts(sellerFirst)[1]);
  assert.equal(sellerFirst.visits.small.table, visits.small.table);
});

test('OFFSET은 뒤로 갈수록 늘고 이어 읽기는 첫 화면과 같다', () => {
  const all = [sellerFirst.first.large, offset1000, offset100000, after];
  assert.ok(sellerFirst.sameRows);
  assert.equal(after.buffers, sellerFirst.first.large.buffers);
  assert.deepEqual(rows(byOffset).map((r) => r.slice(2)), all.map((r) => [n(touched(r)), times(r.buffers)]));
  assert.ok(byOffset.reading.includes(`${after.scanned + after.removed}건은 돌려준 ${after.scanned}건과 취소한 주문 ${after.removed}건`));
  const text = paragraph('실제로 DB는');
  [`**${times(offset100000.buffers)}**`, times(offset100000Forced.buffers)].forEach((v) => assert.ok(text.includes(v), v));
  assert.ok(Math.abs(touched(offset100000Forced) - 105_000) < 500);
});

test('51번째 화면의 출력은 관측값과 같다', () => {
  const plan = code('51번째 화면(OFFSET 1000)의 출력');
  assert.ok(offset1000.plan.startsWith('Limit (actual rows=20.00'));
  ['Limit (actual rows=20)', `on orders (actual rows=${offset1000.scanned})`, `Removed by Filter: ${offset1000.removed}`, `shared hit=${offset1000.buffers}`, `${n(offset1000.scanned)}건을 만들었고`]
    .forEach((v) => assert.ok(plan.includes(v), v));
  has(paragraph('`OFFSET`으로 버린'), offset1000.scanned - 20, offset1000.removed);
});

test('이어 읽기 코드의 값은 앞 화면의 마지막 주문이다', () => {
  assert.ok(code('앞 화면의 마지막 주문에서 이어 읽기').includes(`('${seen.at}', ${seen.id})`));
});

test('끝까지 넘기면 만드는 행과 갈라지는 경계', () => {
  const open = offset100000.scanned;
  const pages = Math.ceil(open / 20);
  const made = Array.from({ length: pages }, (_, i) => Math.min((i + 1) * 20, open)).reduce((a, b) => a + b);
  const text = paragraph('이 판매자의 프로그램은');
  [`${n(open)}건은 ${n(pages)}화면`, `**${Math.floor(made / 1e8)}억 ${n(Math.round((made % 1e8) / 1e4 / 100) * 100)}만 건**`].forEach((v) => assert.ok(text.includes(v), v));
  has(paragraph('드문 일이 아닙니다'), '12', '20', pages - 1, sellerFirst.splitTies);
});

test('OR로 풀어 쓰면 다시 앞에서부터 읽고, 시각의 상한을 더하면 이어 읽는다', () => {
  const { body, figure: picture } = card('묶어서 비교할 수 없는 ORM');
  has(body[0], afterWithOr.removed, afterWithOr.buffers);
  assert.deepEqual(cells(picture).map((r) => r[1]), [after, afterWithOr, afterWithOrBound].map((p) => times(p.buffers)));
});

test('부분 인덱스는 버리는 행을 없앤다', () => {
  const [full, small] = [sellerFirst.pending, partial.first];
  assert.equal(small.removed, 0);
  has(paragraph('첫째에 걸린'), full.removed, full.buffers, small.buffers);
  const { body, figure: picture } = card('부분 인덱스');
  has(body[0], partial.pages, sellerFirst.pages);
  assert.deepEqual(cells(picture).slice(0, 3), [
    [`${n(sellerFirst.pages)}페이지`, `${partial.pages}페이지`], [`${n(full.removed)}건`, `${small.removed}건`], [times(full.buffers), times(small.buffers)]]);
});

test('skip scan은 앞 컬럼의 값이 몇 가지일 때 구간을 여러 번 찾는다', () => {
  const { body, figure: picture } = card('skip scan');
  has(body[1], skipScan.scanned, skipScan.searches, skipScan.buffers);
  assert.deepEqual(cells(picture).slice(1), [[times(skipScan.searches), times(first.small.searches)], [times(skipScan.buffers), times(first.small.buffers)]]);
});

test('한 달 합계', () => {
  assert.ok(table > 0);
  has(figure('어떤 조회에').note, orders.small, timeFirst.month.small.buffers, sellerFirst.month.small.buffers, '20');
});

test('0.1ms로 가정한 시간의 계산', () => {
  assert.equal((first.tiny.buffers * 0.1 / 1000).toFixed(1), '0.5');
  assert.equal((sellerFirst.first.tiny.buffers * 0.1).toFixed(1), '1.5');
  has(paragraph('버퍼 접근이 곧'), '0.1', first.tiny.buffers, '0.5', sellerFirst.first.tiny.buffers, '1.5');
});

test('기본 설정처럼 병렬 쿼리를 켜도 계획과 접근이 모두 같다', () => {
  const [off, on] = ['observed.json', 'observed-parallel.json'].map(read);
  assert.ok(!JSON.stringify(on).includes('Gather'));
  // 계획의 글에는 공유 버퍼에 있었는지(hit, read)가 실행마다 달라 뺀다.
  const values = (result) => JSON.parse(JSON.stringify(result, (key, value) => (['plan', 'peakMiB'].includes(key) ? undefined : value)));
  assert.deepEqual(values(on), values(off));
});

test('전체의 최근 주문은 시각이 같은 것끼리만 다시 정렬한다', () => {
  const { plan, buffers } = timeFirst.everyone;
  ['Incremental Sort', 'Presorted Key: created_at\n'].forEach((v) => assert.ok(plan.includes(v), v));
  assert.ok(paragraph('새 인덱스를').includes(`${buffers}번 접근`));
});

test('버퍼 접근 횟수에는 정렬의 임시 파일이 들어 있지 않다', () => {
  const { plan, buffers } = offset100000;
  assert.match(plan, new RegExp(`shared hit=${buffers}, temp read=\\d+ written=\\d+`));
});

test('방향이 섞인 정렬은 취소한 주문을 뺀 행만 정렬에 넘긴다', () => {
  const { scanned, removed } = sellerFirst.mixed;
  assert.ok(card('정렬 방향이 섞일 때').body[1].includes(`${scanned + removed}건을 읽어 취소한 한 건을 빼고 ${scanned}건만`));
  assert.equal(removed, 1);
});
