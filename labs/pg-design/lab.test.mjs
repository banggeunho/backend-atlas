// 사용: node --test lab.test.mjs : 설계 연습의 크기, 접근 횟수, 계산을 원고와 대조한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { connect, dataBytes, startServer } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';

const { sections, animation } = JSON.parse(readFileSync(new URL('../../content/postgresql/13-design-practice.json', import.meta.url), 'utf8'));
const blocks = sections.flatMap((x) => x.blocks);
const numbers = (text) => (text.match(/\d[\d,]*(\.\d+)?/g) ?? []).map((x) => Number(x.replaceAll(',', '')));
const outputs = blocks.filter((x) => x.experiment).map((x) => x.experiment.output.split('\n').slice(1).map((line) => line.split('\t').slice(1).map((cell) => numbers(cell)[0])));
const code = (title) => blocks.find((x) => x.code?.title === title).code.source;
const bars = blocks.filter((x) => x.figure?.diagram.type === 'bars').map((x) => x.figure.diagram.rows);
const card = (term) => blocks.find((x) => x.card?.term === term).card;
const paragraph = (start) => {
  const found = blocks.filter((x) => x.text?.startsWith(start));
  assert.equal(found.length, 1, `문단을 찾지 못함: ${start}`);
  return numbers(found[0].text);
};
const sum = (list) => list.reduce((a, b) => a + b);
const tenth = (value) => Number(value.toFixed(1));
const gigabytes = (pages, times = 100) => (pages * times * 8192) / 1e9;

const ROWS = 1_000_000;
const DAY = 300_000;
const [DATABASE, DAILY_WAL] = [200, 25];
const minutes = (database, wal) => 20 + (database * 1000) / 200 / 60 + (wal * 1000) / 50 / 60 + 30;

let server;
let db;
const pages = {};
const lists = [];
before(async () => {
  server = await startServer({ name: 'node-pg-design', settings: s.SETTINGS, lifetime: 170 });
  db = await connect(server);
  for (const rows of [ROWS / 4, ROWS / 2, ROWS]) {
    await s.load(server, db, rows);
    pages.orders = await s.pagesOf(db, s.RELATIONS.orders);
    pages.item = await s.pagesOf(db, s.RELATIONS.order_item);
    console.log('데이터 폴더(MB)', Math.round(dataBytes(server) / 1e6));
    await s.addSmallSeller(db, rows);
    const { draft, chosen } = await s.listAccesses(db);
    lists.push([draft.count, chosen.count]);
    assert.match(draft.plan, /using orders_time/);
    assert.match(chosen.plan, /using orders_seller/);
  }
});
after(() => server?.stop());

test('주문과 항목의 크기', () => {
  const measured = [pages.orders[0], sum(pages.orders.slice(1)), pages.item[0], sum(pages.item.slice(1))];
  const rows = [...measured, sum(measured)];
  assert.deepEqual(outputs[0], rows.map((count) => [count, tenth(gigabytes(count))]));
  assert.ok(measured[1] + measured[3] > sum(measured) / 2);
  const overview = pages.orders[0] + pages.orders[1] + pages.orders[2] + pages.orders[4];
  assert.ok(paragraph('크기는 페이지로').includes(tenth(gigabytes(overview))));
  const day = ((pages.orders[0] + pages.item[0]) * DAY) / ROWS;
  assert.deepEqual(paragraph('회의에서는 메모리부터').slice(1, 4), [Math.round(day / 100) * 100, Math.round((day * 8192) / 1e6), Math.round((day * 30 * 8192) / 1e9)]);
  const rebuild = Math.round(gigabytes(sum(pages.orders)));
  assert.deepEqual(paragraph('디스크는 데이터'), [rebuild, 3, DAILY_WAL, 10]);
  const total = DATABASE + rebuild * 2 + DAILY_WAL;
  assert.deepEqual(numbers(code('프라이머리 DB의 디스크 어림')), [DATABASE, rebuild * 2, DAILY_WAL, total, Math.round(total / 0.7), 30]);
  assert.equal(paragraph('인덱스는 다릅니다')[0], Math.round(gigabytes(pages.orders[2] + pages.orders[3])));
  assert.equal(numbers(blocks.find((x) => x.experiment).experiment.reading)[0], Math.round(gigabytes(sum(measured))));
  const indexes = pages.orders.slice(2).map((count) => gigabytes(count));
  assert.deepEqual([Math.round(Math.min(...indexes)), Math.round(Math.max(...indexes))], [4, 7]);
});

test('전체 주문이 두 배면 시각이 앞인 인덱스의 접근도 두 배다', () => {
  assert.deepEqual(outputs[1], lists);
  assert.ok(lists.slice(1).every(([draft], i) => Math.abs(draft / lists[i][0] - 2) < 0.02));
  const expected = lists[2][0] * 100;
  assert.deepEqual(paragraph('이 비율이').slice(0, 4), [1, Math.round(expected / 10_000), 8, Math.round((expected * 8192) / 1e9)]);
  assert.equal(paragraph('이 비율이')[4], Math.round((pages.orders[0] * 100) / 10_000));
});

test('들어오는 속도와 WAL', () => {
  const perSecond = DAY / 86_400;
  assert.deepEqual(paragraph('하루 30만 건을'), [30, 86_400, 1, tenth(perSecond), Math.round(perSecond * 10), 1]);
  assert.equal(Math.round((35 * 10 * 8192) / 1e6), 3);
  assert.equal(Math.round((DAY * 10 * 8192) / 1e9), DAILY_WAL);
  assert.equal(35 * 0.4, 14);
});

test('복구 시간', () => {
  const [weekly, daily] = [minutes(DATABASE, DAILY_WAL * 7), minutes(DATABASE, DAILY_WAL)].map(Math.round);
  assert.deepEqual(bars[0].map((row) => row.value), [weekly, 120, daily]);
  assert.deepEqual(numbers(code('일주일에 한 번 백업할 때의 복구 시간')), [20, 17, DATABASE, 200, 58, DAILY_WAL * 7, 50, 30, weekly]);
  assert.deepEqual(paragraph('일주일에 한 번 백업하면'), [7, DAILY_WAL * 7, weekly]);
  assert.deepEqual(paragraph('백업을 **하루에'), [DAILY_WAL, Math.round(DAILY_WAL / 0.05 / 60), daily, 120 - daily, daily - 20]);
  assert.ok(daily + daily - 20 > 120);
  assert.ok(animation.states[0].captions.at(-1).includes(`약 ${daily}분`));
  const verdicts = blocks.find((x) => x.figure?.answers === '초안에서는 어디가 가장 먼저 막힐까?').figure.diagram.rows.map((row) => numbers(row.cells[0])[0]);
  assert.deepEqual(verdicts, [Math.round(lists[2][0] / 100), 3, undefined, weekly]);
  const orders = sum([...pages.orders, ...pages.item]);
  const rest = Math.round(DATABASE - gigabytes(orders));
  const big = Math.round(gigabytes(orders, 1000)) + rest;
  const [same, tenfold] = [minutes(big, DAILY_WAL), minutes(big, DAILY_WAL * 10)].map(Math.round);
  assert.deepEqual(bars[1].map((row) => row.value), [tenfold, 120, same]);
  assert.deepEqual(paragraph('**주문이 10억'), [10, big - rest, rest, big, Math.round(big / 0.2 / 60), same, DAILY_WAL * 10, Math.round((DAILY_WAL * 10) / 0.05 / 60), tenfold]);
  assert.ok(animation.states.at(-1).captions.at(-1).includes(`${tenfold}분`));
  const fourHours = (DAILY_WAL * 10) / 6;
  assert.deepEqual(paragraph('목록은 10억 건에서도').slice(1), [Math.round(fourHours), Math.round(minutes(big, fourHours)), big]);
  bars.flat().forEach((row) => assert.equal(numbers(row.display)[0], row.value));
  const cells = card('가정이 틀리면').figure.diagram.rows.map((row) => row.cells.map((cell) => numbers(cell.text ?? cell)[0]));
  const halfFilled = Math.round((24 * 7) / 0.2 / 60);
  assert.deepEqual(numbers(card('가정이 틀리면').body[0]), [DAILY_WAL, 2, 0.6, Math.round(minutes(DATABASE, 0.6 * 7)), 1, 200, halfFilled]);
  assert.ok(minutes(DATABASE, 0.6 * 7) + halfFilled < 120);
  assert.deepEqual(cells, [0.6, DAILY_WAL].map((wal) => [minutes(DATABASE, wal * 7), minutes(DATABASE, wal)].map(Math.round)));
});

test('autovacuum과 큰 판매자의 어림', () => {
  const dead = DAY * 3;
  assert.equal(numbers(card('1억 행의 autovacuum').body[0]).at(-1), Math.round((1e8 * 0.2) / dead));
  assert.ok((1e8 * 0.01) / dead > 1 && (1e8 * 0.01) / dead < 1.5);
  assert.equal(Math.round(81 * 0.4), 32);
  assert.equal(Math.round(gigabytes(pages.orders[0])), 10);
});

test('원고의 인덱스와 이어 읽기가 실행된다', async () => {
  const statements = code('두 목록의 인덱스와 이어 읽기').replace(/^--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean);
  await db.query('DROP INDEX orders_seller, orders_customer, orders_time');
  for (const statement of statements.slice(0, 2)) await db.query(statement);
  await db.query('ANALYZE orders');
  await db.query(`PREPARE next_screen (integer, timestamptz, bigint) AS ${statements[2]}`);
  const plan = (await db.query("EXPLAIN (COSTS OFF) EXECUTE next_screen (2, '2026-06-01', 500000)")).join('\n');
  assert.match(plan, /using orders_seller/);
  assert.match(plan, /Index Cond: .*ROW\(created_at, id\)/);
});

test('보관을 켜지 않은 서버는 0이어도 off로 보인다', async () => {
  const [[mode, waiting]] = await db.query(code('보관을 가장 오래 기다린 시간').replace(/;$/, ''));
  assert.deepEqual([mode, waiting], ['off', '0']);
});
