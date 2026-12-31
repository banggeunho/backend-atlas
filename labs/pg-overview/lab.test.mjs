// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 표와 계산을 다시 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { connect, dataBytes, startServer } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';

const { sections } = JSON.parse(readFileSync(new URL('../../content/postgresql/00-overview.json', import.meta.url), 'utf8'));
const blocks = sections.flatMap((x) => x.blocks);
const experiments = blocks.filter((x) => x.experiment).map((x) => x.experiment);
const [states, sizes] = experiments.map((x) => x.output.split('\n').slice(1).map((line) => line.split('\t').slice(1)));
const bars = blocks.find((x) => x.figure?.diagram.type === 'bars').figure;
const pageFigure = blocks.find((x) => x.figure?.kind === '내부 구조도').figure;
const bufferCard = blocks.find((x) => x.card?.term === '공유 버퍼의 크기').card;

// 문단을 첫머리로 찾아 그 안의 수를 나온 순서대로 뽑는다. 어느 하나가 바뀌어도 걸린다.
const numbers = (text) => (text.match(/\d[\d,]*(\.\d+)?/g) ?? []).map((x) => Number(x.replaceAll(',', '')));
const paragraph = (start) => {
  const found = blocks.filter((x) => x.text?.startsWith(start));
  assert.equal(found.length, 1, `문단을 찾지 못함: ${start}`);
  return found[0].text;
};
const sum = (list) => list.reduce((a, b) => a + b);
const gigabytes = (pages) => Number(((pages * 100 * 8192) / 1e9).toFixed(1));

const RELATIONS = ['orders', 'orders_pkey', 'orders_seller_created', 'orders_no'];
const [FIRST, SECOND] = [s.ORDERS + 1, s.ORDERS + 2];
const LABEL = { absent: '없음', clean: '있음', dirty: '고침' };
const DAILY_ORDERS = 300_000;

let server;
let db;
let pages;
before(async () => {
  server = await startServer({ name: 'node-pg-overview', settings: s.SETTINGS, lifetime: 300 });
  db = await connect(server);
  await s.load(server, db);
  pages = [];
  for (const name of RELATIONS) pages.push(await s.pagesOf(db, name));
});
after(() => server?.stop());

const label = async (page) => LABEL[await s.bufferState(db, page)];
const look = async (page, id) => [await label(page), (await s.inFile(db, page, id)) ? '있음' : '없음'];

test('주문 100만 건의 페이지 수와 1억 건의 크기', async () => {
  const total = sum(pages);
  assert.deepEqual(sizes.map(([measured]) => numbers(measured)[0]), [...pages, total]);
  assert.deepEqual(sizes.map(([, computed]) => numbers(computed)[0]), [...pages, total].map(gigabytes));
  assert.deepEqual(numbers(paragraph('페이지로 세면')), [100, pages[0], 1, 100, pages[0] * 100, 8, gigabytes(pages[0])]);
  assert.equal(numbers(paragraph('그렇다고'))[0], gigabytes(total));
  assert.deepEqual(numbers(paragraph('1억 건이')), [1, gigabytes(total), 0.6, 25]);
  assert.ok(sum(pages.slice(1)) > pages[0]);
  assert.deepEqual(numbers(experiments[1].setup), [s.ORDERS / 10_000, 1, 100, 8, 8192]);
  assert.deepEqual(numbers(bufferCard.body[0]).slice(0, 3), [128, 8, (128 * 2 ** 20) / 8192]);
  assert.ok((128 * 2 ** 20) / (total * 100 * 8192) < 0.01);
  console.log('데이터 폴더(MB)', Math.round(dataBytes(server) / 1e6));
});

test('작은 테이블에서 201번 주문이 들어가는 자리', async () => {
  const small = await s.smallTable(db, 201);
  const [[first, , perPage], second, [from, last, slot]] = small;
  assert.deepEqual(small.map(([, , rows]) => rows), [81, 81, 39]);
  assert.deepEqual(numbers(paragraph('작은 테이블로')), [perPage, last - 1, 0, 1, 2, slot - 1, last, 2, slot]);
  assert.deepEqual(numbers(paragraph('고칠 곳은')), [last, 2, slot]);
  assert.deepEqual(numbers(paragraph('주문 번호 인덱스를')), [last, 2, slot, 2]);
  const ranges = Object.fromEntries(pageFigure.diagram.nodes.map((node) => [node.id, numbers(node.sub ?? node.label)]));
  assert.deepEqual([ranges.p0, ranges.p1, ranges.p2], [[first, perPage], second.slice(0, 2), [from, last - 1]]);
  assert.deepEqual(ranges.i, [last, 2]);
  assert.deepEqual(numbers(pageFigure.note), [perPage]);
});

test('새 행을 처음 읽는 조회는 페이지를 고친다', async () => {
  const page = await s.lastPage(db);
  await db.query('CHECKPOINT');
  assert.notEqual(await label(page), '고침');
  await s.readPage(db, page);
  assert.equal(await label(page), '고침');
});

test('응답할 때 WAL은 저장돼 있고 데이터 파일에는 새 주문이 없다', async () => {
  await s.clean(db);
  db = await s.restartCleanly(server);
  const page = await s.lastPage(db);
  const seen = [await look(page, FIRST)];
  await s.readPage(db, page);
  seen.push(await look(page, FIRST));
  const saved = await s.save(db, FIRST);
  assert.equal(saved.page, page);
  assert.deepEqual(saved.records.map((r) => r.name), ['Heap INSERT', ...Array(3).fill('Btree INSERT_LEAF'), 'Transaction COMMIT']);
  assert.ok(saved.records.every((r) => r.saved));
  seen.push(await look(page, FIRST));

  // 조회가 페이지를 고치므로 상태를 먼저 본다.
  db = await s.killAndRestart(server);
  const revived = await look(page, FIRST);
  assert.ok(await s.exists(db, FIRST));
  assert.equal(await label(page), '고침');

  await s.save(db, SECOND);
  assert.deepEqual(await look(page, SECOND), ['고침', '없음']);
  await db.query('CHECKPOINT');
  seen.push(await look(page, SECOND), revived);
  assert.deepEqual(seen, states);
});

test('다 넣은 뒤 만든 판매자 인덱스는 더 작다', async () => {
  await s.rebuildSellerIndex(db);
  const rebuilt = await s.pagesOf(db, 'orders_seller_created');
  assert.deepEqual(numbers(experiments[1].reading), [rebuilt, gigabytes(sum(pages)), 128, 1]);
  assert.ok(rebuilt < pages[2]);
});

test('하루에 늘어나는 양과 WAL의 계산', () => {
  const day = (count) => (count / s.ORDERS) * DAILY_ORDERS;
  const megabytes = (count) => Math.round((day(count) * 8192) / 1e6);
  const [onlyChanges, wholePages] = [(DAILY_ORDERS * 2000) / 1e6, (DAILY_ORDERS * 10 * 8192) / 1e6];
  const ratio = Math.round(wholePages / onlyChanges / 10) * 10;
  assert.deepEqual(bars.diagram.rows.map((row) => row.value), [megabytes(sum(pages)), onlyChanges, wholePages]);
  assert.deepEqual(bars.diagram.rows.map((row) => row.display), [`약 ${megabytes(sum(pages))}MB`, `${onlyChanges / 1000}GB`, `약 ${Math.round(wholePages / 1000)}GB`]);
  assert.deepEqual(numbers(bars.note), [30, 2, 80]);
  assert.deepEqual(numbers(paragraph('그렇다고')).slice(1), [30, Math.round(day(pages[0]) / 100) * 100, megabytes(pages[0]), megabytes(sum(pages))]);
  assert.deepEqual(numbers(paragraph('WAL은 다르게')), [2, 30, onlyChanges / 1000]);
  assert.deepEqual(numbers(paragraph('그런데 WAL에')), [10, 30, 10, 8, Math.round(wholePages / 1000), 9]);
  assert.deepEqual(numbers(paragraph('두 가정의')), [ratio, 9]);
});
