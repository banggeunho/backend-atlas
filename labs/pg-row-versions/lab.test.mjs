// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 숫자를 다시 확인한다. 몇 분 걸린다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { connect, dataBytes, startServer } from '../pg-common/pg.mjs';
import { numbersAt } from './places.mjs';
import * as s from './scenarios.mjs';

const OFF = { autovacuum: 'off', synchronous_commit: 'off', max_parallel_workers_per_gather: 0, max_parallel_maintenance_workers: 0 };
const chapter = JSON.parse(readFileSync(new URL('../../content/postgresql/02-row-versions.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((x) => x.blocks);
const [oneByOne, atOnce] = blocks.filter((x) => x.experiment)
  .map((x) => x.experiment.output.split('\n').slice(1).map((line) => line.split('\t')));
const cardTable = (term) => blocks.find((x) => x.card?.term === term).card.figure.diagram.rows
  .map(({ label, cells }) => [label, ...cells.map((c) => c.text ?? c)]);
const at = numbersAt(chapter);
const mb = (pages) => `${Math.round((pages * 8) / 1024)}MB`;
const n = (value) => value.toLocaleString('en-US');
const percent = (part, all) => `${Number(((100 * part) / all).toFixed(1))}%`;
const near = (text, value, allowed, what) => {
  const written = Number(text.replaceAll(',', ''));
  assert.ok(Math.abs(written - value) <= allowed, `${what}: 원고 ${text}, 측정 ${value}`);
};

let server;
let db;
let peak = 0;
const measured = async () => {
  peak = Math.max(peak, dataBytes(server));
  return s.sizes(db);
};

before(async () => {
  server = await startServer({ name: 'node-pg-row-versions', settings: OFF, lifetime: 570 });
  db = await connect(server, '120s');
  await db.query('CREATE EXTENSION pageinspect');
  await s.prepareOrders(db);
});
after(() => {
  console.log('데이터 폴더의 최대 크기(MB)', Math.round(peak / 1e6));
  server?.stop();
});

test('한 행씩 커밋: HOT 비율과 크기가 원고와 같다', async () => {
  const conditions = [[100, false], [100, true], [80, false], [80, true]];
  const rows = [];
  const notHot = [];
  for (const [fillfactor, updatedIndex] of conditions) {
    await s.load(server, db, { fillfactor, updatedIndex });
    const start = await s.sizes(db);
    await db.query('CALL sell(200000)');
    const end = await measured();
    console.log(fillfactor, updatedIndex, end);
    assert.deepEqual([start.pkey, end.pkey], [2745, 2745]);
    if (updatedIndex) assert.equal(end.dead, 200_000);
    rows.push([`${fillfactor}, ${updatedIndex ? '있음' : '없음'}`, percent(end.hot, end.updates),
      `${n(start.table)} → ${n(end.table)}`, updatedIndex ? `${n(start.updated)} → ${n(end.updated)}` : '']);
    notHot.push([end.updates - end.hot, end.newpage]);
  }
  assert.deepEqual(oneByOne, rows);
  const [plain, , loose] = rows.map((row) => [row[1], ...row[2].split(' → ')]);
  assert.deepEqual(cardTable('fillfactor를 바꿀 때').filter(([label]) => label !== '처음 고칠 때'), [
    ['처음', `${plain[1]}장`, `${loose[1]}장`], ['20만 번의 HOT', plain[0], loose[0]], ['20만 번 뒤', `${plain[2]}장`, `${loose[2]}장`]]);
  at('담당자가 본 글의 처방은', ['100', '80', '136행', '108행', '100만', `${plain[1]}장`, `${loose[1]}장`]);
  at('기본 키 인덱스는 네 조건 모두', ['2,745장', '20만']);
  at('100 그대로 뒀습니다', ['100', '80', `${n(Math.round((9260 - 7353) / 100) * 100)}장`]);
  cardTable('HOT 비율 보는 법').forEach(([label, plain, moved], i) => {
    near(plain, notHot[i][0], 60, `${label} HOT 아님`);
    near(moved, notHot[i][1], 60, `${label} 다른 페이지로`);
  });
});

test('새로 채운 테이블에서 처음 1만 번은 HOT가 적다', async () => {
  await s.load(server, db);
  await db.query('CALL sell(10000)');
  const { hot, updates } = await s.sizes(db);
  const first = `${Math.round((100 * hot) / updates)}%`;
  at('빈 곳이 **저절로 생기기**', [`${Math.round(Number(oneByOne[0][1].replace('%', '')))}%`, '1만', first]);
});

test('한 번에 모두: 80으로 비운 테이블이 가장 크게 끝난다', async () => {
  const rows = [];
  for (const fillfactor of [100, 80, 50]) {
    await s.load(server, db, { fillfactor });
    const start = await s.sizes(db);
    await s.updateAll(db);
    const end = await measured();
    await s.vacuumStock(db);
    rows.push([String(fillfactor), n(start.table), n(end.table), percent(end.hot, end.updates), n((await s.sizes(db)).table)]);
  }
  assert.deepEqual(atOnce, rows);
  const [[, before, full], [, , loose]] = rows;
  const pages = (text) => Number(text.replace(',', ''));
  const facts = Object.fromEntries(chapter.situation.facts.map(({ label, value }) => [label, value]));
  assert.equal(facts['배치 전'], `${before}페이지, ${mb(pages(before))}`);
  assert.equal(facts['배치 뒤'], `${full}페이지, ${mb(pages(full))}`);
  assert.equal(facts['20%를 비운 테이블'], `배치 뒤 ${loose}페이지`);
  at('한 오픈마켓은 상품', ['100만', mb(pages(before))]);
  at('안전 재고(`safety`)를', [mb(pages(full))]);
  at('빈 곳을 남겨 두면 된다는 글', ['20%', mb(pages(loose))]);
  at('이미 115MB가 된 파일은', [mb(pages(full))]);
});

test('배치는 인덱스도 키우고, 치운 뒤 되풀이하면 테이블은 더 커지지 않는다', async () => {
  await s.load(server, db, { updatedIndex: true });
  const start = await s.sizes(db);
  await s.updateAll(db);
  const end = await measured();
  console.log('배치', start, end);
  assert.deepEqual([end.table, end.hot], [14_706, 0]);
  assert.ok(end.updated > 1.9 * start.updated);
  at('옛 버전 100만 개가', ['100만', `${n(start.table)}장`, '100만', `${n(start.table)}장`, `${n(end.table)}장`, '100만', `${n(start.pkey)}장`, `${n(end.pkey)}장`]);
  await s.vacuumStock(db);
  await s.updateAll(db);
  const again = await measured();
  console.log('되풀이', again);
  assert.equal(again.hot, 0);
  at('두 배로 느는 것은 처음 한 번', ['100', `${n(again.table)}장`]);
  await s.load(server, db, { fillfactor: 80, updatedIndex: true });
  await s.updateAll(db);
  assert.equal(n((await measured()).table), atOnce[1][2], '인덱스가 있어도 테이블의 페이지 수는 같다');
});

test('본문의 어림은 식으로 구한 값과 맞는다', () => {
  const rowBytes = 24 + 32 + 4;
  const full = Math.floor((8192 - 24) / rowBytes);
  const loose = Math.floor((8192 * 0.8 - 24) / rowBytes);
  assert.deepEqual([full, loose, full - loose], [136, 108, 28]);
  assert.equal(Math.ceil(1e6 / full), 7353);
  assert.equal(chapter.concepts[0].here.match(/\d+행/)[0], `${full}행`);
  at('20%를 비워 둔 테이블은 어떨까요', ['20%', `${loose}행`, `${full - loose}개`, '1번', `${full - loose}번`, `${full - loose + 1}번`, `${loose - (full - loose)}행`]);
  at('나머지 80행은 새 페이지로 가고', [`${loose}행`, `${full - loose}개`, `${loose - (full - loose)}행`, '20%']);
  at('같은 페이지에 들어갔습니다. `updated_at`', [`${full - loose}개`]);
  at('옛 버전이 비켜 주지 않으니', [`${loose - (full - loose)}개`, `${loose}개`]);
  at('배치는 한 트랜잭션이라 끝날 때까지', ['100만', '20%', `${full - loose}행`, `${loose - (full - loose)}행`]);
  at('100만 행으로 셈하면', ['100만', '74만', `${loose}개`, '6,860장', '9,260장', '16,120장']);
  const outside = (1e6 * 80) / 108;
  assert.equal(Math.round(outside / 1e4), 74);
  assert.equal(Math.round(outside / 108 / 10) * 10, 6860);
  assert.equal(Math.round((9260 + outside / 108) / 10) * 10, 16_120);
});

test('10만 행씩 나눠도 사이에 VACUUM을 해야 8,089장에서 멈춘다', async () => {
  await s.load(server, db);
  await s.updateInChunks(db, { vacuum: true });
  const { table } = await measured();
  assert.equal(table, 8089);
  at('배치는 상품 번호 10만 개씩', ['10만', '14,706장', `${n(table)}장`]);
  await s.load(server, db);
  await s.updateInChunks(db, { vacuum: false });
  assert.equal((await measured()).table, 14_704);
  await s.load(server, db);
  await s.updateInScatteredChunks(db);
  const scattered = (await measured()).table;
  console.log('흩은 묶음', scattered);
  assert.ok(scattered < 9000, '같은 페이지를 다시 찾아가면 커밋만 나눠도 앞 묶음의 옛 버전이 치워진다');
});

test('다섯 행이 든 페이지에서 칸과 인덱스 항목이 바뀌는 순서', async () => {
  const look = async (table) => [await s.page(db, table), await s.entries(db, `${table}_pkey`)];
  const sell = (table) => db.query(`UPDATE ${table} SET quantity = quantity - 1, updated_at = updated_at + interval '1 second' WHERE product_id = 2`);
  const clean = (table) => db.query(`VACUUM (INDEX_CLEANUP ON) ${table}`);
  const rest = ['3 행', '4 행', '5 행'];
  await s.small(db, 'plain', false);
  await sell('plain');
  assert.deepEqual(await look('plain'), [['1 행', '2 행', ...rest, '6 행'], [1, 2, 3, 4, 5]]);
  await clean('plain');
  assert.deepEqual(await look('plain'), [['1 행', '2→6', ...rest, '6 행'], [1, 2, 3, 4, 5]]);
  await sell('plain');
  await clean('plain');
  assert.deepEqual(await look('plain'), [['1 행', '2→7', ...rest, '6 빈 자리', '7 행'], [1, 2, 3, 4, 5]]);
  await s.small(db, 'indexed', true);
  await sell('indexed');
  assert.equal((await look('indexed'))[1].filter((x) => [2, 6].includes(x)).length, 2, '2번 상품의 항목이 둘이다');
  await clean('indexed');
  assert.deepEqual(await look('indexed'), [['1 행', '2 빈 자리', ...rest, '6 행'], [1, 6, 3, 4, 5]]);
});

test('인덱스에 쓰인 방식마다 HOT가 되는지 원고의 표와 같다', async () => {
  const word = (hot) => (hot ? 'HOT' : '안 됨');
  for (const [label, changed, same] of cardTable('HOT를 막는 컬럼')) {
    assert.equal(word(await s.isHot(db, s.INDEXED_AS[label], 'safety + 1')), changed, label);
    assert.equal(word(await s.isHot(db, s.INDEXED_AS[label], 'safety')), same, label);
  }
  assert.equal(await s.isHot(db, s.INDEXED_AS.BRIN, 'safety + 1'), true);
});

test('진단 명령은 그대로 실행된다', async () => {
  const commands = blocks.find((x) => x.steps).steps.flatMap(({ look }) => look.match(/SELECT [^`]+;/g) ?? []);
  assert.equal(commands.length, 3);
  for (const sql of commands) assert.equal((await db.run(sql.slice(0, -1))).code, '00000', sql);
});
