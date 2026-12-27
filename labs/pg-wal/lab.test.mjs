// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 숫자를 다시 확인한다. 몇 분 걸린다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { connect, dataBytes, startServer } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';
import { SETTINGS, TIMED_SETTINGS } from './settings.mjs';

const chapter = JSON.parse(readFileSync(new URL('../../content/postgresql/09-wal.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((x) => x.blocks);
const [byPlace, byCheckpoint] = blocks.filter((x) => x.experiment)
  .map((x) => x.experiment.output.split('\n').slice(1).map((line) => line.split('\t').slice(1).map((v) => Number(v.replace(/[^\d.]/g, '')))));
const figures = blocks.flatMap((x) => [x.figure, x.card?.figure].filter(Boolean));
const bars = (label) => figures.find((f) => f.diagram.label.startsWith(label)).diagram.rows.map((r) => r.value);
const says = (part, text) => assert.ok(JSON.stringify(part).includes(text), `원고에 없음: ${text}`);
const mb = (bytes) => bytes / 1e6;
const whole = (bytes) => `${Math.round(mb(bytes))}MB`;
const tenth = (bytes) => `${mb(bytes).toFixed(1)}MB`;
// 페이지가 채워진 모양과 WAL 파일의 경계에 따라 조금씩 달라진다.
const near = (actual, written, slack = 0.02) => assert.ok(Math.abs(actual - written) <= Math.max(written * slack, 0.06), `${actual}은 원고의 ${written}과 다름`);

let server;
let db;
let peak = 0;
const start = async (settings, lifetime) => {
  server = await startServer({ name: 'node-pg-wal', settings, lifetime });
  db = await connect(server);
  await db.query('CREATE EXTENSION pg_walinspect');
};
before(() => start(SETTINGS, 580));
after(() => {
  console.log('데이터 폴더의 최대 크기(MB)', Math.round(peak / 1e6));
  server?.stop();
});
const measured = async (options) => {
  const wal = await s.oneSupplier(server, db, options);
  peak = Math.max(peak, dataBytes(server));
  return wal;
};

test('같은 1만 행이라도 처음 바뀌는 페이지의 수가 WAL의 양을 정한다', async () => {
  const scattered = await measured();
  const rows = await s.rowBytes(db, s.supplier(1));
  near(mb(rows), bars('가격 1만 개')[0]);
  const { all, hot } = await s.hotUpdates(db);
  assert.ok(all === 20_000 && hot > 9000, `둘째 배치는 대부분 HOT다: ${hot}`);
  const neighbors = await measured({ ids: s.NEIGHBORS });
  const again = await measured({ checkpointJustBefore: false });
  [scattered, neighbors, again].forEach((wal, i) => {
    near(wal.images, byPlace[i][0], 0.005);
    near(mb(wal.bytes), byPlace[i][1]);
  });
  const { table, index } = scattered.byRelation;
  const [, other, tableBar, indexBar] = bars('가격 1만 개');
  near(mb(table.bytes), tableBar);
  near(mb(index.bytes), indexBar);
  near(mb(scattered.bytes - scattered.imageBytes), other, 0.05);
  says(chapter.sections, '한 페이지에 107개씩');
  says(chapter.sections, `인덱스 페이지 ${index.pages}장`);
  says(chapter.sections, `전체 페이지가 ${tenth(neighbors.imageBytes)}뿐`);
  says(chapter.sections, `이 팀의 WAL은 ${Math.floor((scattered.imageBytes / scattered.bytes) * 100)}%가 전체 페이지`);
  for (const part of [chapter.symptom, chapter.situation, chapter.explain]) says(part, whole(scattered.bytes));
  for (const part of [chapter.symptom, chapter.situation]) says(part, `${mb(rows).toFixed(2)}MB`);
  says(chapter.situation, `약 ${Math.round(scattered.bytes / rows / 10) * 10}배`);
  says(chapter.situation, `모두 더해도 ${(mb(rows) * 10).toFixed(1)}MB`);
  says(chapter.situation, `WAL ${tenth(neighbors.bytes)}`);
  says(chapter.predict, tenth(again.bytes));
});

test('고치지 않고 훑기만 해도, 가격에 인덱스가 있어도 WAL이 는다', async () => {
  const scan = await s.afterFirstBatch(server, db, () => db.query(s.SCAN_ONLY));
  says(chapter.sections, `\`SELECT\`가 WAL을 ${whole(scan.bytes)} 남겼습니다`);
  const oneRow = await s.afterFirstBatch(server, db, () => db.query(s.ONE_BY_NAME));
  says(chapter.sections, `고쳤더니 ${whole(oneRow.bytes)}가 남았습니다`);
  await s.loadProduct(server, db);
  assert.equal(await s.rowsPerPage(db), 107);
  const from = await db.value('SELECT pg_current_wal_insert_lsn()');
  await db.query(s.SCAN_ONLY);
  const left = Number(await db.value(`SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), '${from}')`));
  assert.ok(left < 100_000, `미리 VACUUM한 테이블은 훑어도 거의 남기지 않는다: ${left}`);
  const indexed = await measured({ priceIndex: true });
  assert.equal((await s.hotUpdates(db)).hot, 0);
  says(chapter.sections, `HOT가 되지 않아 WAL이 ${whole(indexed.bytes)}가 됐습니다`);
});

test('체크포인트 뒤 첫 행만 페이지를 통째로 남긴다', async () => {
  const { first, next, pages } = await s.threeRowsOnePage(server, db);
  assert.equal(pages, 1, '세 행은 같은 페이지에 있다');
  assert.deepEqual([first.images > 0, next.images], [true, 0]);
  says(chapter.sections, `첫 행은 WAL을 ${first.bytes.toLocaleString('en-US')}바이트`);
  says(chapter.sections, `다음 행은 ${next.bytes.toLocaleString('en-US')}바이트`);
});

test('체크포인트가 뜸하면 WAL은 줄고 다시 적용할 양은 는다', async () => {
  const rows = [];
  for (const every of [1, 3, 10]) rows.push(await s.tenSuppliers(server, db, every));
  rows.forEach(({ total, worst }, i) => {
    near(mb(total), byCheckpoint[i][0]);
    near(mb(worst), byCheckpoint[i][1]);
  });
  const [often, , once] = rows;
  says(chapter.sections, `전체 페이지만 **${whole(once.images[0])}**`);
  says(chapter.sections, `첫 공급사가 ${whole(once.replays[0])}를 남겼고`);
  says(chapter.sections, `한 곳에 ${tenth((once.total - once.replays[0]) / 9)}씩만`);
  says(chapter.sections, `${Math.floor(mb(often.total) / 100) * 100}MB대에서 ${Math.floor(mb(rows[1].total) / 50) * 50}MB대로`);
});

test('압축은 전체 페이지를 줄인다', async () => {
  const [off, lz4, pglz, zstd] = bars('압축 방법');
  assert.equal(off, byPlace[0][1]);
  for (const [method, written] of Object.entries({ lz4, pglz, zstd })) near(mb((await s.compressed(server, db, method)).bytes), written);
});

test('비동기 커밋은 마지막 몇 건을 잃을 수 있고 동기 커밋은 잃지 않는다', async () => {
  const off = await s.killWhileSaving(server, 'off', 20_000);
  // 잃는 건수는 멈춘 순간에 따라 달라 고정하지 않는다. 원고의 값은 관찰한 가장 큰 값이다.
  console.log('비동기 커밋에서 잃은 건수', off.lost);
  assert.equal(off.count, off.last, '중간이 빠지지 않는다');
  db = off.db;
  const on = await s.killWhileSaving(server, 'on', 1000);
  db = on.db;
  assert.equal(on.lost, 0);
});

test('시간으로 시작한 체크포인트가 끝나기 전에는 두 간격 치 가까이 다시 적용한다', async () => {
  server.stop();
  await start(TIMED_SETTINGS, 300);
  const { replays, checkpoints } = await s.timedCheckpoints(server, db);
  assert.ok(checkpoints >= 2);
  const written = Number(JSON.stringify(chapter.sections).match(/다시 적용할 WAL이 (\d+)MB까지/)[1]);
  near(mb(Math.max(...replays)), written, 0.1);
});

test('막대에 적은 값은 막대의 길이와 같다', () => {
  const rows = figures.filter((f) => f.diagram.type === 'bars').flatMap((f) => f.diagram.rows);
  assert.ok(rows.length >= 8);
  rows.forEach((row) => assert.equal(Number.parseFloat(row.display), row.value, row.label));
});

test('원고의 어림 계산', () => {
  says(chapter.sections, `1만 × 8KB, 많아야 약 ${Math.round((10_000 * 8192) / 1e6)}MB`);
  says(chapter.sections, `30만 × 10 × 8KB, 약 ${Math.round((300_000 * 10 * 8192) / 1e9)}GB`);
  says(chapter.sections, `세 배, 기본값으로 ${(3 * 0.2).toFixed(1)}초`);
  says(chapter.sections, `약 ${(Math.round(1_000_000 / 107 / 50) * 50).toLocaleString('en-US')}페이지`);
});
