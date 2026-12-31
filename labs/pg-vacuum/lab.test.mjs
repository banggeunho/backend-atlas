// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 숫자를 다시 확인한다. 몇 분 걸린다.
// PG_VERSION=18.7이면 그 버전에서 돌리고, 19에만 있는 REPACK은 건너뛴다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, before, test } from 'node:test';
import { connect, dataBytes, runFile, startServer, waitFor } from '../pg-common/pg.mjs';
import { numbersAt } from '../pg-row-versions/places.mjs';
import { load } from '../pg-row-versions/scenarios.mjs';
import * as s from './scenarios.mjs';

const VERSION = process.env.PG_VERSION ?? '19.0';
const OFF = { autovacuum: 'off', max_prepared_transactions: 2, bgwriter_lru_maxpages: 0, synchronous_commit: 'off', max_parallel_workers_per_gather: 0, max_parallel_maintenance_workers: 0 };
const raw = readFileSync(new URL('../../content/postgresql/03-vacuum.json', import.meta.url), 'utf8');
const chapter = JSON.parse(raw);
const at = numbersAt(chapter);
const mb = (pages) => `${Math.round((pages * 8) / 1024)}MB`;
const blocks = chapter.sections.flatMap((x) => x.blocks);
const [holders, batches] = blocks.filter((x) => x.experiment)
  .map((x) => x.experiment.output.split('\n').slice(1).map((line) => line.split('\t')));
const queries = (title) => blocks.find((x) => x.code?.title === title).code.source.split(';').map((x) => x.trim()).filter(Boolean);
const sql = (title) => queries(title)[0];
const cardRows = (term) => blocks.find((x) => x.card?.term === term).card.figure.diagram.rows;
const n = (value) => value.toLocaleString('en-US');
const tenThousands = (value) => (value ? `${value / 10_000}만` : '0');
const tuples = ({ removed, kept }) => [removed, kept].map(tenThousands);
const stateNote = (id) => blocks.find((x) => x.figure?.answers.startsWith('치운 뒤 파일')).figure.diagram.states.find((x) => x.id === id).note;
const pagesIn = (text) => text.match(/[\d,]+장/g);

let server;
let b;
let peak = 0;
const watchDisk = () => { peak = Math.max(peak, dataBytes(server)); };

before(async () => {
  server = await startServer({ name: 'node-pg-vacuum', image: `postgres:${VERSION}-trixie`, settings: OFF, lifetime: 570 });
  b = await connect(server, '60s');
  runFile(server, 'schema.sql', { tables: 'product,orders' });
});
after(() => {
  console.log(VERSION, '데이터 폴더의 최대 크기(MB)', Math.round(peak / 1e6));
  server?.stop();
});

// 시험이 도중에 실패해도 열린 트랜잭션이 다음 시험을 막지 않게 한다.
afterEach(() => b.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()"));

test('번호나 시점을 붙잡은 트랜잭션만 VACUUM을 막는다', async () => {
  const rows = [];
  for (const [name, statements] of Object.entries(s.HOLDERS)) {
    const { a, state, xid, xmin, during } = await s.holding(server, b, statements);
    assert.equal(state, statements.length ? 'idle in transaction' : 'idle');
    const held = [xid && '받은 번호', xmin && '보는 시점'].filter(Boolean).join(', ') || '없음';
    rows.push([name, held, tenThousands(during.removed), tenThousands(during.kept)]);
    if (xid || xmin) assert.equal(during.cutoff, xid || xmin, 'VACUUM이 알려 준 경계가 붙잡은 번호와 같다');
    a.close();
    watchDisk();
  }
  assert.deepEqual(holders, rows);
});

test('stock을 읽지 않은 트랜잭션도 막고, 찾는 쿼리에 나온다', async () => {
  const { a, during } = await s.holding(server, b, s.OTHER_TABLE);
  assert.deepEqual([during.removed, during.kept], [0, 300_000]);
  const find = sql('경계를 붙잡은 연결 찾기');
  const [top] = await b.query(find);
  assert.equal(top[0], a.pid);
  assert.ok(Number(top[6]) >= 1);
  await b.query('CREATE ROLE plain');
  await b.query('SET ROLE plain');
  const [hidden] = await b.query(find);
  await b.query('RESET ROLE');
  assert.deepEqual([hidden[0], hidden[2], hidden[3]], [a.pid, '', ''], '권한이 없으면 상태와 시작 시각이 비어 있다');
  assert.match(hidden[7], /insufficient privilege/);
  a.close();
});

test('커서와 준비된 트랜잭션도 막고, 다른 데이터베이스의 연결은 막지 않는다', async () => {
  const cursor = await s.holding(server, b, s.CURSOR);
  assert.deepEqual([cursor.state, cursor.during.removed, cursor.during.kept], ['idle in transaction', 0, 300_000]);
  cursor.a.close();
  await load(server, b);
  const other = await s.connectElsewhere(server, b);
  await s.change(b, 0, 300_000);
  const everywhere = sql('경계를 붙잡은 연결 찾기').replace('datname = current_database()', 'true');
  assert.equal((await b.query(everywhere))[0][0], other.pid, '조건이 없으면 상관없는 연결이 맨 위에 나온다');
  assert.ok(!(await b.query(sql('경계를 붙잡은 연결 찾기'))).some(([pid]) => pid === other.pid));
  const free = await s.vacuum(b);
  assert.deepEqual([free.removed, free.kept], [300_000, 0]);
  const prepared = queries('경계를 붙잡은 연결 찾기')[1];
  for (const one of ['COMMIT', 'BEGIN', 'SELECT pg_current_xact_id()', "PREPARE TRANSACTION 'elsewhere'"]) await other.a.query(one);
  await s.change(b, 0, 300_000);
  assert.deepEqual(await b.query(prepared), [], '다른 데이터베이스의 준비된 트랜잭션은 나오지 않는다');
  assert.equal((await s.vacuum(b)).removed, 300_000);
  await other.a.query("ROLLBACK PREPARED 'elsewhere'");
  other.a.close();
  await load(server, b);
  await s.prepareTransaction(server);
  await s.change(b, 0, 300_000);
  const held = await s.vacuum(b);
  assert.deepEqual([held.removed, held.kept], [0, 300_000]);
  assert.deepEqual((await b.query(prepared)).map((row) => row.slice(0, 2)), [['left', held.cutoff]]);
  await b.query("ROLLBACK PREPARED 'left'");
  assert.equal((await s.vacuum(b)).removed, 300_001, '되돌린 한 행의 버전까지 치운다');
});

const whileRunning = async (settings, command, isRunning) => {
  await load(server, b);
  const other = await connect(server);
  for (const setting of settings) await other.query(setting);
  const running = other.run(command).catch(() => {});
  await waitFor(() => isRunning(other.pid), command);
  await s.change(b, 0, 300_000);
  const { removed, kept } = await s.vacuum(b);
  const xmin = await b.value(`SELECT backend_xmin IS NOT NULL FROM pg_stat_activity WHERE pid = ${other.pid}`);
  const isCandidate = (await b.query(sql('경계를 붙잡은 연결 찾기'))).some(([pid]) => pid === other.pid);
  assert.ok(await isRunning(other.pid), `${command}이 아직 실행 중이어야 한다`);
  await b.query(`SELECT pg_terminate_backend(${other.pid}, 5000)`);
  await running;
  return { xmin, isCandidate, removed, kept };
};

test('다른 테이블의 일반 VACUUM은 시점이 있어도 막지 않고, 후보에서 빠진다', async () => {
  await b.query('CREATE TABLE slow AS SELECT n FROM generate_series(1, 300000) AS n');
  const isRunning = async (pid) => (await b.query(`SELECT 1 FROM pg_stat_progress_vacuum WHERE pid = ${pid}`)).length > 0;
  const seen = await whileRunning(['SET vacuum_cost_delay = 100', 'SET vacuum_cost_limit = 1'], 'VACUUM slow', isRunning);
  assert.deepEqual(seen, { xmin: 't', isCandidate: false, removed: 300_000, kept: 0 });
  await b.query('DROP TABLE slow');
});

test('다른 테이블의 VACUUM FULL과 REPACK은 막고, 후보에 남는다', async () => {
  await b.query(`CREATE FUNCTION slowly(n integer) RETURNS integer IMMUTABLE LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_sleep(coalesce(nullif(current_setting('lab.sleep', true), ''), '0')::float8); RETURN n; END $$`);
  await b.query('CREATE TABLE rebuilt AS SELECT 1 AS n');
  await b.query('CREATE INDEX ON rebuilt (slowly(n))');
  const isRunning = async (pid) => (await b.query(`SELECT 1 FROM pg_stat_activity WHERE pid = ${pid} AND wait_event = 'PgSleep'`)).length > 0;
  const commands = VERSION.startsWith('18') ? ['VACUUM FULL rebuilt'] : ['VACUUM FULL rebuilt', 'REPACK rebuilt'];
  for (const command of commands) {
    const { isCandidate, removed, kept } = await whileRunning(["SET lab.sleep = '60'"], command, isRunning);
    assert.deepEqual([isCandidate, removed, kept], [true, 0, 300_000], command);
  }
  await b.query('DROP TABLE rebuilt');
});

test('같은 시점을 보는 연결이 둘이면 하나만 끊어서는 경계가 움직이지 않는다', async () => {
  await load(server, b);
  const readers = [await connect(server), await connect(server)];
  for (const reader of readers) for (const one of s.OTHER_TABLE) await reader.query(one);
  await s.change(b, 0, 300_000);
  const candidates = await b.query(sql('경계를 붙잡은 연결 찾기'));
  const { cutoff, removed } = await s.vacuum(b);
  assert.equal(removed, 0);
  assert.deepEqual(candidates.filter((row) => row[5] === cutoff).map(([pid]) => pid).sort(), readers.map(({ pid }) => pid).sort());
  const end = async ({ pid }) => b.query(`SELECT pg_terminate_backend(${pid}, 5000)`);
  await end(readers[0]);
  assert.deepEqual((({ removed: gone, kept }) => [gone, kept])(await s.vacuum(b)), [0, 300_000]);
  await end(readers[1]);
  assert.equal((await s.vacuum(b)).removed, 300_000);
});

test('붙잡은 동안 두 번 고치면 60만 개가 남고, 끝낸 뒤 치워도 파일은 그대로다', async () => {
  const { a, during, size } = await s.holding(server, b, s.HOLDERS['REPEATABLE READ로 조회']);
  assert.equal(size[0], 9559);
  assert.deepEqual(cardRows('VERBOSE의 줄 읽기').map((r) => r.cells[0].text ?? r.cells[0]), tuples(during));
  await s.change(b, 300_000, 600_000);
  assert.equal((await s.vacuum(b)).kept, 600_000);
  const ended = await s.finish(a, b);
  watchDisk();
  assert.deepEqual([ended.after.removed, ended.after.kept, ended.size[0]], [600_000, 0, 11_765]);
  at('어느 날 57MB이던', [...[7353, size[0], ended.size[0]].map(mb), '60만']);
  at('정산을 끝내고 다시', ['60만', `${n(ended.size[0])}장`, mb(ended.size[0])]);
  at('파일은 그대로 뒀습니다', [mb(ended.size[0])]);
  at('그 기록에는 치운 행이', ['0개', '60만']);
  at('저절로 치워지지는 않습니다', ['60만']);
  const label = (state, step) => chapter.animation.states.find(({ id }) => id === state).events.filter((x) => x.step === step && x.type === 'mark')[0].label;
  assert.equal(label('held', 4), `죽은 행 ${tenThousands(ended.after.removed)}`);
  assert.equal(label('ended', 2), `${tenThousands(ended.after.removed)} 치움`);
  at('맨 위에 나온 연결은 정산', ['60만']);
  at('주문이 재고 30만 행을', ['30만', '30만']);
  assert.equal(chapter.situation.facts.find(({ label }) => label === '못 치운 죽은 행').value, `${n(ended.after.removed)}개`);
});

test('치운 자리는 다시 쓰이고, 다시 만들면 처음 크기가 된다', async () => {
  const { a } = await s.holding(server, b, s.HOLDERS['REPEATABLE READ로 조회']);
  const { after: cleaned, size } = await s.finish(a, b);
  assert.deepEqual(cardRows('VERBOSE의 줄 읽기').map((r) => r.cells[1].text ?? r.cells[1]), tuples(cleaned));
  assert.equal(size[0], 9559);
  await s.change(b, 300_000, 600_000);
  assert.equal((await s.pages(b))[0], 9559);
  const reader = await connect(server);
  await reader.query('BEGIN');
  await reader.query('SELECT 1 FROM stock LIMIT 1');
  const full = b.run('VACUUM FULL stock');
  const waits = () => reader.query("SELECT mode FROM pg_locks WHERE relation = 'stock'::regclass AND NOT granted");
  assert.deepEqual(await waitFor(async () => { const r = await waits(); return r.length && r; }, 'VACUUM FULL의 락'), [['AccessExclusiveLock']]);
  await reader.query('COMMIT');
  reader.close();
  assert.equal((await full).code, '00000');
  watchDisk();
  assert.equal((await s.pages(b))[0], 7353);
  assert.deepEqual(['before', 'after', 'reuse', 'rewrite'].map((id) => pagesIn(stateNote(id))), [['7,353장', '9,559장'], ['9,559장'], ['9,559장'], ['7,353장']]);
});

test('끝이 통째로 비었을 때만 파일이 줄어든다', async () => {
  const [end] = await s.deleteAndVacuum(server, b, 'product_id > 900000');
  const [scattered] = await s.deleteAndVacuum(server, b, 'product_id % 10 = 0');
  at('끝의 10%를 지우고', ['10%', '7,353장', `${n(end)}장`, '10%', `${n(scattered)}장`]);
  const sixteenth = 7353 / 16;
  assert.ok(7353 * 0.04 < sixteenth && 7353 * 0.07 > sixteenth && 7353 * 0.07 < 1000);
  assert.equal((await s.deleteAndVacuum(server, b, 'product_id > 960000'))[0], 7353);
  assert.ok((await s.deleteAndVacuum(server, b, 'product_id > 930000'))[0] < 7353);
  at('파일은 끝에서만', ['1,000장', '16']);
});

test('묶음 사이에 치워야 하고, 오래된 시점이 있으면 소용이 없다', async () => {
  const rows = [];
  for (const way of s.BATCHES) {
    rows.push([way, ...(await s.batch(server, b, way)).map(n)]);
    watchDisk();
  }
  rows.push(['위와 같고, 오래된 시점이 있음', ...(await s.batchUnderSnapshot(server, b)).map(n)]);
  watchDisk();
  console.log(rows);
  assert.deepEqual(batches, rows);
  at('첫 묶음의 새 버전만', [`${Math.round((8089 - 7353) / 10) * 10}장`]);
});

test('시작 기준과 기본값', async () => {
  const boot = async (name) => Number(await b.value(`SELECT boot_val FROM pg_settings WHERE name = '${name}'`));
  const [base, scale, max] = [await boot('autovacuum_vacuum_threshold'), await boot('autovacuum_vacuum_scale_factor'), await boot('autovacuum_vacuum_max_threshold')];
  assert.deepEqual([base, scale, max], [50, 0.2, 100_000_000]);
  const start = (rows, limit = Infinity) => Math.min(limit, base + scale * rows);
  assert.deepEqual([1e6, 1e8, 1e9].map((rows) => start(rows)), [200_050, 20_000_050, 200_000_050]);
  assert.deepEqual([1e6, 1e8, 1e9].map((rows) => start(rows, max)), [200_050, 20_000_050, 100_000_000]);
  const word = (value) => (value >= 1e8 ? `${value / 1e8}억` : `${Math.round(value / 1e4).toLocaleString('en-US')}만`);
  const about = (value) => (value === max ? word(value) : `약 ${word(value)}`);
  assert.deepEqual(cardRows('기준의 상한').map(({ cells }) => cells.map((c) => c.text ?? c)), [1e6, 1e8, 1e9].map((rows) => [about(start(rows)), about(start(rows, max))].map((x) => x.replace(/2\.\d+억/, '2억'))));
  at('비율로 정하니', ['100만', '20만', '1억', '2,000만']);
  at('버전을 올렸어도 비율은', ['20%', '1억', word(max / scale), '1억']);
  at('autovacuum이 묶음 사이에', [word(start(1e6))]);
  at('그래서 큰 테이블에는 비율을', ['1%', '1억', word(base + 0.01 * 1e8)]);
  at('이 일을 사람이 때맞춰', [`${base}행`, `${scale * 100}%`]);
  at('급한 정도는', ['2억', '2억']);
  at('넘으면 안 되는 한도는', ['2억', '21억', '1억', '300만']);
  const others = { autovacuum_max_workers: 3, autovacuum_naptime: 60, autovacuum_freeze_max_age: 200_000_000, autovacuum_vacuum_insert_threshold: 1000,
    autovacuum_vacuum_insert_scale_factor: 0.2, log_autovacuum_min_duration: 600_000, idle_in_transaction_session_timeout: 0, transaction_timeout: 0 };
  for (const [name, value] of Object.entries(others)) assert.equal(await boot(name), value, name);
  const insertBase = await boot('autovacuum_vacuum_insert_threshold');
  const insertScale = `${100 * await boot('autovacuum_vacuum_insert_scale_factor')}%`;
  at('**넣기만 하는 테이블**', [`${n(insertBase)}행`, insertScale, insertScale]);
});

test('본문의 SQL과 진단 명령은 그대로 실행된다', async () => {
  await b.query('CREATE EXTENSION pgstattuple');
  for (const title of ['큰 테이블만 더 자주 치우기', 'freeze가 가장 밀린 테이블']) assert.equal((await b.run(sql(title))).code, '00000', title);
  const commands = blocks.find((x) => x.steps).steps.flatMap(({ look }) => look.match(/(SELECT|VACUUM) [^`]+;/g) ?? []);
  assert.equal(commands.length, 3);
  for (const one of commands) assert.equal((await b.run(one.slice(0, -1))).code, '00000', one);
  await b.query('SET ROLE plain');
  const { code, notices } = await b.run('VACUUM (VERBOSE) stock');
  await b.query('RESET ROLE');
  assert.equal(code, '00000', '권한이 없어도 오류가 아니다');
  assert.match(notices, /permission denied to vacuum "stock", skipping it/);
});

test('REPACK (CONCURRENTLY) 뒤에는 시점을 먼저 고정한 트랜잭션에 0행으로 보인다', { skip: VERSION.startsWith('18') }, async () => {
  const { code, old, fresh } = await s.repackUnderSnapshot(server, b);
  watchDisk();
  assert.deepEqual([code, old, fresh], ['00000', 0, 1_000_000]);
});
