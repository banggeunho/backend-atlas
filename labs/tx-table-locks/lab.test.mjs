// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 결과를 다시 확인한다. IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { connect, dataBytes, runFile, startServer, waitFor } from '../pg-common/pg.mjs';
import { runDdl } from './migrate.mjs';
import * as s from './scenarios.mjs';

const image = process.env.IMAGE ?? 'postgres:19.0-trixie';
const CHAPTER = new URL('../../content/transactions/10-table-locks.json', import.meta.url);
const skip = !existsSync(CHAPTER);
const blocks = () => JSON.parse(readFileSync(CHAPTER, 'utf8')).sections.flatMap((x) => x.blocks);
const source = (title) => blocks().find((x) => x.code?.title.startsWith(title)).code.source;
const says = (sentence) => assert.ok(readFileSync(CHAPTER, 'utf8').includes(sentence), `원고에 없는 문장: ${sentence}`);
const parts = (text) => text.split(';').map((x) => x.replace(/^--.*$/gm, '').trim()).filter(Boolean);
const OK = '00000';
const FK = 'ALTER TABLE order_item ADD CONSTRAINT item_order FOREIGN KEY (order_id) REFERENCES orders (id)';
let server;
let on;
const undo = () => on.ddl.query(s.UNDO);
const openReport = async () => { await on.report.query('BEGIN'); await on.report.query(s.REPORT); };
// pg의 client처럼 오류를 code와 함께 던진다.
const client = (session) => ({ query: async (sql) => {
  const { code, message } = await session.run(sql);
  if (code !== OK) throw Object.assign(new Error(message), { code });
} });

before(async () => {
  server = await startServer({ name: 'node-pg-tx-table-locks', image, lifetime: 180 });
  runFile(server, 'schema.sql');
  runFile(server, 'load.sql', { product_rows: 2000, order_rows: 30_000, promotion_rows: 100 });
  // 원본을 복사한 데이터베이스는 orders의 OID까지 같다. 원본에 다른 연결이 없을 때만 복사할 수 있어 먼저 만든다.
  const twin = await connect(server);
  for (const one of ['\\c template1', 'CREATE DATABASE twin TEMPLATE postgres', '\\c twin']) await twin.run(one);
  assert.equal(await twin.value('SELECT current_database()'), 'twin');
  const [report, ddl, watch, ...readers] = await Promise.all(Array.from({ length: 8 }, () => connect(server)));
  on = { report, ddl, watch, readers, twin };
});
after(() => {
  if (!server) return;
  console.log('데이터 디렉터리(MB)', Math.round(dataBytes(server) / 1e6));
  server.stop();
});

test('원고의 표: 새 조회는 ALTER 뒤에 서고, 포기하면 앞이 열려 있어도 지나간다', { skip }, async () => {
  const forever = await s.queue(on);
  await undo();
  const limited = await s.queue(on, { timeout: '1s' });
  await on.ddl.query('RESET lock_timeout');
  for (const r of [forever, limited]) {
    assert.equal(r.reportState.state, 'idle in transaction');
    assert.deepEqual(r.alter.blockers, [on.report.pid]);
    assert.deepEqual(r.reads.map((x) => x.blockers), Array(5).fill([on.ddl.pid]), '막은 것은 통계 조회가 아니라 ALTER다');
    assert.deepEqual(r.codes.reads, Array(5).fill(OK));
    assert.equal(r.own, OK, '이미 락을 쥔 트랜잭션은 다시 조회할 수 있다');
  }
  assert.deepEqual([forever.codes.alter, forever.column, limited.codes.alter, limited.column, limited.stillOpen], [OK, 1, '55P03', 0, 'idle in transaction']);
  const rows = blocks().find((x) => x.experiment).experiment.output.split('\n').slice(1).map((l) => l.split('\t'));
  assert.deepEqual(rows, [
    ['기다린 새 조회', '5개 모두', '5개 모두'], ['새 조회를 막은 것', 'ALTER', 'ALTER'], ['ALTER의 결과', '통계가 커밋한 뒤 성공', limited.codes.alter],
    ['새 조회가 지나간 때', 'ALTER가 끝난 뒤', '통계가 열려 있을 때'], ['더해진 컬럼', '있음', '없음'],
  ]);
});

test('기다리는 동안 저장은 멈추고 다른 테이블은 지나간다. ALTER를 취소하면 풀린다', async () => {
  await openReport();
  const altering = on.ddl.run(s.ALTER);
  await s.waiting(on.watch, on.ddl);
  const [first, second] = on.readers;
  assert.equal((await first.run('SELECT count(*) FROM product')).code, OK);
  const saving = second.run('UPDATE orders SET total_amount = total_amount WHERE id = 11');
  assert.deepEqual((await s.waiting(on.watch, second)).blockers, [on.ddl.pid]);
  await on.watch.query(`SELECT pg_cancel_backend(${on.ddl.pid})`);
  assert.deepEqual([(await altering).code, (await saving).code], ['57014', OK]);
  await on.report.query('ROLLBACK');
});

test('BEGIN 없이 끝난 조회는 락을 남기지 않는다', async () => {
  await on.report.query(s.REPORT);
  await on.ddl.query("SET lock_timeout = '1s'");
  assert.equal((await on.ddl.run(s.ALTER)).code, OK);
  await on.ddl.query('RESET lock_timeout');
  await undo();
});

test('원고의 lock_timeout 코드는 그대로 실행되고 설정을 남기지 않는다', { skip }, async () => {
  for (const one of parts(source('2초만 기다리고'))) assert.equal((await on.ddl.run(one)).code, OK, one);
  assert.equal(await on.ddl.value('SHOW lock_timeout'), '0');
  await undo();
  assert.equal((await on.ddl.run(parts(source('배포할 때'))[0])).code, OK);
  await undo();
});

test('원고의 다시 시도하는 코드는 실습 파일과 같다', { skip }, () => {
  const file = readFileSync(new URL('./migrate.mjs', import.meta.url), 'utf8');
  assert.equal(file.split('\n').slice(1).join('\n').trim(), source('사이를 두고'));
});

test('다시 시도: 앞이 커밋한 뒤 세 번째에 성공하고, 쉬는 동안 조회는 지나간다', { skip }, async () => {
  await openReport();
  const naps = [];
  const sleep = async (ms) => {
    naps.push(ms);
    assert.equal((await on.readers[0].run(s.READ)).code, OK);
    if (naps.length === 2) await on.report.query('COMMIT');
  };
  assert.deepEqual([await runDdl(client(on.ddl), s.ALTER, sleep), naps, await s.hasColumn(on.watch)], [3, [10_000, 20_000], 1]);
  says('통계 조회가 커밋한 뒤 세 번째에 컬럼이 더해졌습니다');
  says('쉬는 시간은 10초, 20초로 늘립니다');
  await undo();
});

test('다시 시도: 정한 횟수에서 멈추고, 다른 오류는 바로 올린다', async () => {
  const fake = (code) => {
    const sent = [];
    return { sent, query: async (sql) => { sent.push(sql); if (sql === 'DDL') throw Object.assign(new Error(), { code }); } };
  };
  const busy = fake('55P03');
  let naps = 0;
  await assert.rejects(runDdl(busy, 'DDL', async () => { naps += 1; }), /앞의 트랜잭션/);
  assert.deepEqual([busy.sent.filter((x) => x === 'ROLLBACK').length, naps], [5, 4]);
  const broken = fake('42701');
  await assert.rejects(runDdl(broken, 'DDL', async () => {}), { code: '42701' });
  assert.equal(broken.sent.filter((x) => x === 'DDL').length, 1);
});

test('원고의 명령별 표: 막는 것', { skip }, async () => {
  const blocked = async (sql, table) => {
    const { read, write } = await s.lockOf(on, sql, table);
    if (read === '55P03') return '조회와 저장';
    return write === '55P03' ? '저장' : '막지 않음';
  };
  const both = async (sql) => {
    const found = [await blocked(sql, 'order_item'), await blocked(sql, 'orders')];
    assert.equal(found[0], found[1]);
    return found[0] === '저장' ? '두 테이블의 저장' : found[0];
  };
  const add = (type) => `ALTER TABLE orders ADD COLUMN c ${type}`;
  const time = async (sql) => ((await s.rewrites(on, sql)) ? '다시 쓰는 동안' : '짧음');
  const seen = [
    await blocked('ALTER TABLE orders ADD COLUMN c integer NOT NULL DEFAULT 0'),
    await blocked('ALTER TABLE orders ADD COLUMN c uuid DEFAULT gen_random_uuid()'),
    await blocked('ALTER TABLE orders ALTER COLUMN total_amount TYPE bigint'),
    await both(FK), await both(`${FK} NOT VALID`),
  ];
  await on.ddl.query(`${FK} NOT VALID`);
  seen.push(await both('ALTER TABLE order_item VALIDATE CONSTRAINT item_order'), await blocked('CREATE INDEX t1 ON orders (seller_id)'));
  await on.ddl.query('ALTER TABLE order_item DROP CONSTRAINT item_order');
  const table = blocks().find((x) => x.figure?.answers.startsWith('이 명령은')).figure.diagram.rows;
  assert.deepEqual(table.slice(0, 7).map((r) => r.cells[0].text), seen);
  assert.deepEqual(table.map((r) => r.label), ['ADD COLUMN, DEFAULT 0', 'ADD COLUMN, 무작위 UUID', '컬럼 타입을 int에서 bigint로',
    '외래 키 추가', '외래 키, NOT VALID', 'VALIDATE CONSTRAINT', 'CREATE INDEX', 'CREATE INDEX CONCURRENTLY']);
  assert.deepEqual(table.slice(0, 3).map((r) => r.cells[1].text),
    [await time(add('integer NOT NULL DEFAULT 0')), await time(add('uuid DEFAULT gen_random_uuid()')), await time('ALTER TABLE orders ALTER COLUMN total_amount TYPE bigint')]);
});

test('조회, 저장, 제약 검사, 인덱스, 컬럼 추가가 얻는 락', async () => {
  const mode = async (sql) => (await s.lockOf(on, sql)).modes;
  assert.deepEqual(await mode(s.READ), ['AccessShareLock']);
  assert.deepEqual(await mode('UPDATE orders SET total_amount = 1 WHERE id = 10'), ['RowExclusiveLock']);
  assert.deepEqual(await mode('CREATE INDEX t1 ON orders (seller_id)'), ['ShareLock']);
  assert.deepEqual(await mode(s.ALTER), ['AccessExclusiveLock']);
  assert.deepEqual(await mode('ALTER TABLE orders ALTER seller_id SET STATISTICS 200'), ['ShareUpdateExclusiveLock'], '모든 ALTER가 가장 센 락을 쓰지는 않는다');
});

test('행마다 값이 다른 기본값과 bigint로 바꾸기만 테이블을 다시 쓴다', { skip }, async () => {
  const add = (type) => `ALTER TABLE orders ADD COLUMN c ${type}`;
  const found = [];
  for (const sql of [s.ALTER, add('integer NOT NULL DEFAULT 0'), add('timestamptz DEFAULT now()'), add('timestamptz DEFAULT clock_timestamp()'), add('uuid DEFAULT gen_random_uuid()'), 'ALTER TABLE orders ALTER COLUMN total_amount TYPE bigint'])
    found.push(await s.rewrites(on, sql));
  assert.deepEqual(found, [false, false, false, true, true, true]);
  says('트랜잭션이 시작한 시각이라 한 문장 안에서는 값이 바뀌지 않습니다. 그래서 다시 쓰지 않습니다');
  says('부른 순간의 시각을 돌려주는 `clock_timestamp()`는 다시 씁니다');
});

test('원고의 외래 키와 인덱스는 그대로 실행된다', { skip }, async () => {
  for (const one of parts(source('외래 키를 두 번에'))) assert.equal((await on.ddl.run(one)).code, OK, one);
  assert.equal(await on.watch.value("SELECT convalidated FROM pg_constraint WHERE conname = 'order_item_order_fk'"), 't');
  const [index] = parts(source('저장을 막지 않고'));
  assert.equal((await on.ddl.run(index)).code, OK);
  await on.ddl.query('DROP INDEX orders_seller_idx');
  await on.ddl.query('BEGIN');
  assert.equal((await on.ddl.run(index)).code, '25001');
  await on.ddl.query('ROLLBACK');
});

test('CONCURRENTLY: 앞의 트랜잭션을 기다리지만 막지 않고, 실패하면 쓸 수 없는 인덱스가 남는다', async () => {
  const create = 'CREATE INDEX CONCURRENTLY orders_seller ON orders (seller_id)';
  await on.report.query('BEGIN');
  await on.report.query('UPDATE orders SET total_amount = total_amount WHERE id = 12');
  const creating = on.ddl.run(create);
  await s.waiting(on.watch, on.ddl);
  const state = async () => [await on.watch.value("SELECT indisvalid FROM pg_index WHERE indexrelid = 'orders_seller'::regclass"),
    await on.watch.value('SELECT count(*) FROM pg_stat_progress_create_index')];
  assert.deepEqual(await state(), ['f', '1'], '만드는 중에도 indisvalid는 f다');
  const [reader] = on.readers;
  assert.deepEqual([(await reader.run(s.READ)).code, (await reader.run('UPDATE orders SET total_amount = total_amount WHERE id = 13')).code], [OK, OK]);
  await on.watch.query(`SELECT pg_cancel_backend(${on.ddl.pid})`);
  assert.equal((await creating).code, '57014');
  assert.deepEqual(await state(), ['f', '0'], '실패하면 진행 상황에 나오지 않는다');
  const valid = () => on.watch.value("SELECT indisvalid FROM pg_index WHERE indexrelid = 'orders_seller'::regclass");
  assert.equal(await valid(), 'f');
  assert.equal((await on.ddl.run(create.replace('CONCURRENTLY', 'CONCURRENTLY IF NOT EXISTS'))).code, OK);
  assert.equal(await valid(), 'f', '건너뛸 뿐 고치지 않는다');
  await on.report.query('COMMIT');
  await on.ddl.query('DROP INDEX CONCURRENTLY orders_seller');
  await on.report.query('BEGIN');
  await on.report.query('UPDATE orders SET total_amount = total_amount WHERE id = 12');
  await on.ddl.query("SET lock_timeout = '200ms'");
  assert.equal((await on.ddl.run(create)).code, '55P03');
  await on.ddl.query('RESET lock_timeout');
  await on.report.query('COMMIT');
  await on.ddl.query('DROP INDEX CONCURRENTLY orders_seller');
});

test('한 트랜잭션에 묶으면 앞의 락을 커밋할 때까지 쥔다', async () => {
  const [reader] = on.readers;
  await reader.query("SET lock_timeout = '200ms'");
  await on.ddl.query('BEGIN');
  await on.ddl.query(s.ALTER);
  await on.ddl.query('ANALYZE product');
  assert.equal((await reader.run(s.READ)).code, '55P03');
  await on.ddl.query('ROLLBACK');
  assert.equal((await reader.run(s.READ)).code, OK);
  await reader.query('RESET lock_timeout');
});

test('오류로 중단된 트랜잭션은 롤백하기 전에 락을 풀지만, 저장점 안의 오류는 바깥 락을 풀지 않는다', async () => {
  const [reader] = on.readers;
  await reader.query("SET lock_timeout = '200ms'");
  await on.ddl.query('BEGIN');
  await on.ddl.query(s.ALTER);
  assert.equal((await reader.run(s.READ)).code, '55P03');
  assert.equal((await on.ddl.run('SELECT 1 / 0')).code, '22012');
  assert.deepEqual([(await s.activity(on.watch, on.ddl)).state, (await reader.run(s.READ)).code, (await on.ddl.run('SELECT 1')).code], ['idle in transaction (aborted)', OK, '25P02']);
  await on.ddl.query('ROLLBACK');
  for (const one of ['BEGIN', s.ALTER, 'SAVEPOINT inner_work']) await on.ddl.query(one);
  assert.equal((await on.ddl.run('SELECT 1 / 0')).code, '22012');
  assert.equal((await reader.run(s.READ)).code, '55P03');
  await on.ddl.query('ROLLBACK');
  await reader.query('RESET lock_timeout');
});

test('진단은 테이블의 OID가 같은 다른 데이터베이스의 연결을 잡지 않는다', { skip }, async () => {
  const [holders] = parts(source('orders의 락을'));
  const [waiters] = parts(source('기다리는 연결과'));
  const oid = "SELECT 'orders'::regclass::oid";
  assert.equal(await on.twin.value(oid), await on.watch.value(oid));
  await on.twin.query('BEGIN');
  await on.twin.query(s.REPORT);
  const unfiltered = holders.replace(/  AND l\.database = \([^]*?current_database\(\)\)\n/, '');
  assert.notEqual(unfiltered, holders);
  assert.equal((await on.watch.query(unfiltered)).length, 1, '조건을 빼면 다른 데이터베이스의 연결이 나온다');
  assert.deepEqual([await on.watch.query(holders), await on.watch.query(waiters)], [[], []]);
  await on.twin.query('ROLLBACK');
});

test('pg_read_all_stats만으로는 남의 연결을 끊지 못하고, pg_signal_backend로도 슈퍼유저의 연결은 끊지 못한다', async () => {
  const [reader] = on.readers;
  const tries = async () => (await reader.run(`SELECT pg_terminate_backend(${on.report.pid})`)).code;
  await on.watch.query('CREATE ROLE viewer; GRANT pg_read_all_stats TO viewer');
  await reader.query('SET ROLE viewer');
  assert.equal(await tries(), '42501');
  await on.watch.query('GRANT pg_signal_backend TO viewer');
  assert.equal(await tries(), '42501');
  await reader.query('RESET ROLE');
});

test('원고의 진단: 정상일 때는 비어 있고, 멈추면 통계 조회까지 따라간다', { skip }, async () => {
  const [holders] = parts(source('orders의 락을'));
  const [waiters] = parts(source('기다리는 연결과'));
  assert.deepEqual([await on.watch.query(holders), await on.watch.query(waiters)], [[], []]);
  await openReport();
  assert.deepEqual(await on.watch.query(waiters), [], '열어 두기만 해서는 기다림이 없다');
  const altering = on.ddl.run(s.ALTER);
  await s.waiting(on.watch, on.ddl);
  const reading = on.readers[0].run(s.READ);
  await s.waiting(on.watch, on.readers[0]);
  const found = await on.watch.query(waiters);
  assert.deepEqual(found.map((r) => [r[0], r[1]]), [[on.ddl.pid, `{${on.report.pid}}`], [on.readers[0].pid, `{${on.ddl.pid}}`]]);
  const held = await on.watch.query(holders);
  assert.deepEqual(held.map((r) => r.slice(0, 3)), [[on.report.pid, 'idle in transaction', 'AccessShareLock']], '기다리는 ALTER는 나오지 않는다');
  await on.watch.query(`SELECT pg_cancel_backend(${on.report.pid})`);
  assert.deepEqual((await s.activity(on.watch, on.ddl)).blockers, [on.report.pid], 'cancel로는 풀리지 않는다');
  await on.watch.query(`SELECT pg_terminate_backend(${on.report.pid})`);
  assert.deepEqual([(await altering).code, (await reading).code], [OK, OK]);
  await waitFor(async () => (await on.watch.query(holders)).length === 0, '락이 모두 풀림');
  await undo();
});

test('원고의 오류 코드는 모두 실험에서 나온 것이다', { skip }, () => {
  const text = readFileSync(CHAPTER, 'utf8');
  const codes = [...new Set(text.match(/(?<![\w-])(?:55P\d{2}|25\w{3}|57\d{3}|4\d{4}|23\d{3})(?!\w)/g))].sort();
  assert.deepEqual(codes, ['25001', '55P03']);
  assert.ok(!/ALTER TABLE.{0,3}(은|는) 모두/.test(text));
});
