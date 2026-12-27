// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 결과를 다시 확인한다. 1분 안에 끝난다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { after, afterEach, before, test } from 'node:test';
import { register } from './book.mjs';
import { connect, runFile, startServer } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';

const NO_OVERLAP = `ALTER TABLE promotion ADD CONSTRAINT promotion_no_overlap
  EXCLUDE USING gist (product_id WITH =, period WITH &&)`;
let server;
let on;
// 시험에서 실제로 받은 오류 코드. 끝에서 원고의 자리마다 견준다.
const got = {};
const code = async (sql) => (await on.watch.run(sql)).code;
const drop = (name) => on.watch.query(`ALTER TABLE promotion DROP CONSTRAINT IF EXISTS ${name}`);

before(async () => {
  server = await startServer({ name: 'node-pg-constraints', lifetime: 85 });
  runFile(server, 'schema.sql');
  runFile(server, 'load.sql', { product_rows: 10_000, order_rows: 100_000, promotion_rows: 400 });
  const [a, b, watch] = await Promise.all([connect(server), connect(server), connect(server)]);
  on = { a, b, watch };
});
after(() => server?.stop());
afterEach(() => s.reset(on.watch));

test('앱에서 확인: 둘 다 0건을 보고 겹친 행사 둘이 남는다', async () => {
  const result = await s.checkThenInsert(on);
  assert.deepEqual(result, { seen: [0, 0], codes: [['00000', '00000'], ['00000', '00000']], rows: 2, pairs: 1 });
});

test('이미 겹친 행사가 있으면 제약을 만들지 못한다', async () => {
  assert.equal(await code(NO_OVERLAP), '42704', 'btree_gist가 없으면 bigint를 견주지 못한다');
  await on.watch.query('CREATE EXTENSION btree_gist');
  await s.checkThenInsert(on);
  got.overlapExists = await code(NO_OVERLAP);
  assert.equal(got.overlapExists, '23P01');
});

test('SERIALIZABLE에서는 하나가 40001로 끝난다', async () => {
  const { codes, rows } = await s.checkThenInsert(on, 'BEGIN ISOLATION LEVEL SERIALIZABLE');
  assert.equal(rows, 1);
  assert.ok(codes.flat().includes('40001'));
});

test('조회 결과가 0행이면 FOR UPDATE는 다른 등록을 막지 못한다', async () => {
  const lock = `SELECT id FROM promotion WHERE product_id = 7 AND period && ${s.SECOND}::tstzrange FOR UPDATE`;
  await on.a.query('BEGIN');
  assert.deepEqual(await on.a.query(lock), []);
  await on.b.query('BEGIN');
  assert.deepEqual(await on.b.query(lock), []);
  await on.a.query('ROLLBACK');
  await on.b.query('ROLLBACK');
});

test('CHECK는 다른 행을 보지 못하고, 함수로 돌아가도 동시에 저장하면 통과한다', async () => {
  assert.equal(await code('ALTER TABLE promotion ADD CHECK (NOT EXISTS (SELECT 1 FROM promotion))'), '0A000');
  await on.watch.query(`CREATE FUNCTION no_overlap(p bigint, r tstzrange, me bigint) RETURNS boolean LANGUAGE sql
    AS $$ SELECT NOT EXISTS (SELECT 1 FROM promotion WHERE product_id = p AND period && r AND id <> me) $$`);
  await on.watch.query('ALTER TABLE promotion ADD CONSTRAINT by_function CHECK (no_overlap(product_id, period, id))');
  assert.deepEqual(await s.insertTogether(on), { codes: ['00000', '00000'], rows: 2, pairs: 1 });
  await s.reset(on.watch);
  assert.deepEqual([await code(s.insert(s.FIRST)), await code(s.insert(s.SECOND))], ['00000', '23514']);
  await drop('by_function');
});

test('UNIQUE는 시작과 끝이 똑같은 기간만 막는다', async () => {
  await on.watch.query('ALTER TABLE promotion ADD CONSTRAINT same_value UNIQUE (product_id, period)');
  const codes = [];
  for (const period of [s.FIRST, s.SECOND, s.FIRST]) codes.push(await code(s.insert(period)));
  assert.deepEqual(codes, ['00000', '00000', '23505']);
  await drop('same_value');
});

test('상품 행을 잠그고 세면 뒤에 온 등록이 앞의 행사를 본다', async () => {
  const result = await s.lockParent(on);
  assert.equal(result.waiting.type, 'Lock');
  assert.deepEqual([result.seenByFirst, result.seenBySecond, result.rows], [0, 1, 1]);
  await s.reset(on.watch);
  const old = await s.lockParent(on, 'BEGIN ISOLATION LEVEL REPEATABLE READ');
  assert.deepEqual([old.code, old.seenBySecond, old.rows], ['00000', 0, 1], 'REPEATABLE READ는 오류 없이 새 행사를 놓친다');
});

test('EXCLUDE: 첫째가 끝나기를 기다렸다가 커밋이면 실패하고 롤백이면 저장된다', async () => {
  runFile(server, 'constraints.sql');
  const committed = await s.insertWhileOpen(on, 'COMMIT');
  assert.deepEqual([committed.waiting.state, committed.waiting.type, committed.waiting.event], ['active', 'Lock', 'transactionid']);
  assert.ok(committed.blockedByFirst);
  got.overlap = committed.code;
  assert.deepEqual([committed.code, committed.rows, committed.pairs], ['23P01', 1, 0]);
  assert.equal(await code(s.insert(s.SECOND)), '23P01', '다시 시도해도 같다');
  await s.reset(on.watch);
  const rolledBack = await s.insertWhileOpen(on, 'ROLLBACK');
  assert.ok(rolledBack.blockedByFirst);
  assert.deepEqual([rolledBack.code, rolledBack.rows, rolledBack.pairs], ['00000', 1, 0]);
});

test('EXCLUDE: 둘 다 0건을 본 뒤에 저장해도 하나만 남고, 8일부터로 바꾸면 저장된다', async () => {
  const result = await s.checkThenInsert(on);
  assert.deepEqual([result.seen, result.rows, result.codes[1][0]], [[0, 0], 1, '23P01']);
  assert.equal(await code(s.insert(s.NEXT)), '00000');
  assert.equal(await code(`UPDATE promotion SET period = ${s.SECOND} WHERE product_id = 7 AND period = ${s.NEXT}`), '23P01', '고칠 때도 막는다');
});

test('EXCLUDE: 끝을 포함하면 이어지는 행사와 겹치고, NULL과 빈 기간은 따로 막아야 한다', async () => {
  assert.equal(await code(s.insert(`'[2026-05-01 00:00+09, 2026-05-08 00:00+09]'`)), '00000');
  assert.equal(await code(s.insert(s.NEXT)), '23P01');
  await on.watch.query('CREATE TABLE loose (product_id bigint, period tstzrange, EXCLUDE USING gist (product_id WITH =, period WITH &&))');
  assert.equal(await code(`INSERT INTO loose VALUES (7, ${s.FIRST}), (7, NULL), (7, NULL), (7, 'empty'), (7, 'empty')`), '00000');
  assert.equal(await code(s.insert('NULL')), '23502');
  assert.equal(await code(s.insert(`'empty'`)), '23514');
});

test('lock_timeout을 넘기면 55P03이고, 상대가 끝난 뒤에 다시 하면 답이 정해진다', async () => {
  assert.equal(await on.watch.value("SELECT boot_val FROM pg_settings WHERE name = 'lock_timeout'"), '0');
  await on.a.query('BEGIN');
  await on.a.query(s.insert(s.FIRST));
  await on.b.query("SET lock_timeout = '200ms'");
  got.timeout = (await on.b.run(s.insert(s.SECOND))).code;
  assert.equal(got.timeout, '55P03');
  await on.b.query('RESET lock_timeout');
  await on.a.query('ROLLBACK');
  assert.deepEqual(await s.retryAfterTimeout(on, 'COMMIT'), ['55P03', '55P03', '23P01']);
  await s.reset(on.watch);
  assert.deepEqual(await s.retryAfterTimeout(on, 'ROLLBACK'), ['55P03', '55P03', '00000']);
});

test('같은 순간에 넣으면 늘 하나만 남고, 진 쪽은 23P01이나 40P01이다', async () => {
  const { ok, ...lost } = await s.sameMoment(on);
  assert.equal(ok, 300);
  assert.equal(Object.values(lost).reduce((x, y) => x + y), 300);
  assert.deepEqual(Object.keys(lost).sort(), ['23P01', '40P01']);
  [, got.deadlock] = Object.keys(lost).sort();
  assert.equal(await on.watch.value("SELECT boot_val FROM pg_settings WHERE name = 'deadlock_timeout'"), '1000');
  console.log('같은 순간에 넣기', { ok, ...lost });
});

test('외래 키: 없는 상품과 항목이 남은 주문을 막고, FOR UPDATE는 주문 항목의 저장도 막는다', async () => {
  assert.equal(await code(s.insert(s.FIRST, 99_999)), '23503');
  got.foreignKey = await code('DELETE FROM orders WHERE id = 10');
  assert.equal(got.foreignKey, '23503');
  assert.equal(await s.saveItemWhileLocked(on, 'FOR UPDATE'), '55P03');
  assert.equal(await s.saveItemWhileLocked(on, 'FOR NO KEY UPDATE'), '00000');
});

test('외래 키: 인덱스가 없으면 주문 하나를 지울 때 주문 항목을 모두 읽는다', async () => {
  const [scans, read] = await s.deleteParent(on.watch, 11);
  assert.deepEqual([scans, read], [1, 199_997]);
  got.itemsRead = read;
  await on.watch.query('CREATE INDEX ON order_item (order_id)');
  await on.watch.query('ANALYZE order_item');
  assert.deepEqual(await s.deleteParent(await connect(server), 12), [0, 0, 1]);
});

test('WITHOUT OVERLAPS와 NULL의 카드', async () => {
  await on.watch.query('CREATE TABLE price_period (product_id bigint, period tstzrange, PRIMARY KEY (product_id, period WITHOUT OVERLAPS))');
  const put = (period) => code(`INSERT INTO price_period VALUES (7, ${period})`);
  assert.deepEqual([await put(s.FIRST), await put(s.SECOND), await put(`'empty'`)], ['00000', '23P01', '23514']);
  await on.watch.query('CREATE TABLE n (barcode text UNIQUE, code text UNIQUE NULLS NOT DISTINCT, price integer CHECK (price > 0))');
  assert.equal(await code("INSERT INTO n VALUES (NULL, 'a', NULL), (NULL, 'b', NULL)"), '00000');
  assert.equal(await code("INSERT INTO n VALUES ('x', NULL, 1)"), '00000');
  got.sameNull = await code("INSERT INTO n VALUES ('y', NULL, 1)");
  assert.equal(got.sameNull, '23505');
  const find = steps()[1].look.match(/`(SELECT [^`]+);`/)[1].replace("'promotion'", "'price_period'");
  const found = await on.watch.query(find);
  assert.ok(found.some(([, type, text]) => type === 'p' && text.includes('WITHOUT OVERLAPS')), '진단 2번에서 보인다');
});

test('본문의 등록 코드는 겹침만 안내로 바꾸고 다른 오류는 그대로 던진다', async () => {
  const failing = (error) => ({ query: async () => { throw Object.assign(new Error(), error); } });
  assert.deepEqual(await register({ query: async () => {} }, []), { saved: true });
  assert.deepEqual(await register(failing({ code: '23P01', constraint: 'promotion_no_overlap' }), []), { saved: false, why: 'overlap' });
  await assert.rejects(register(failing({ code: '23P01', constraint: 'other' }), []));
  await assert.rejects(register(failing({ code: '40P01' }), []));
});

const CHAPTER = new URL('../../content/postgresql/01-constraints.json', import.meta.url);
const skip = !existsSync(CHAPTER);
const chapter = () => JSON.parse(readFileSync(CHAPTER, 'utf8'));
const blocks = () => chapter().sections.flatMap((x) => x.blocks);
const steps = () => blocks().find((x) => x.steps).steps;
const source = (title) => blocks().find((x) => x.code?.title.startsWith(title)).code.source;
const parts = (text) => text.split(';').map((x) => x.replace(/^--.*$/gm, '').trim()).filter(Boolean);

test('원고의 표는 실험 결과와 같다', { skip }, async () => {
  await drop('promotion_no_overlap');
  const checked = await s.checkThenInsert(on);
  await s.reset(on.watch);
  await on.watch.query(NO_OVERLAP);
  const committed = await s.insertWhileOpen(on, 'COMMIT');
  await s.reset(on.watch);
  const rolledBack = await s.insertWhileOpen(on, 'ROLLBACK');
  const result = (c) => (c === '00000' ? '저장됨' : c);
  const waited = (r) => (r.blockedByFirst ? 'A를 기다림' : '기다리지 않음');
  const rows = blocks().find((x) => x.experiment).experiment.output.split('\n').slice(1).map((l) => l.split('\t'));
  assert.deepEqual(rows, [
    ['앱에서 확인', waited(checked), result(checked.codes[1][0]), `${checked.rows}개, 겹침`],
    ['EXCLUDE, A 커밋', waited(committed), result(committed.code), `A의 ${committed.rows}개`],
    ['EXCLUDE, A 롤백', waited(rolledBack), result(rolledBack.code), `B의 ${rolledBack.rows}개`],
  ]);
});

test('원고의 SQL은 그대로 실행된다', { skip }, async () => {
  await on.watch.query('ALTER TABLE promotion DROP CONSTRAINT promotion_no_overlap');
  for (const title of ['문제가 된', '같은 상품의', '상품 행을', '이미 겹친'])
    for (const one of parts(source(title))) assert.equal(await code(one), '00000', one);
});

test('원고의 겹친 행사 찾기는 겹친 쌍을 돌려준다', { skip }, async () => {
  await on.watch.query('ALTER TABLE promotion DROP CONSTRAINT IF EXISTS promotion_no_overlap');
  await on.watch.query(parts(source('같은 상품의'))[1]);
  const [find] = parts(source('이미 겹친'));
  assert.deepEqual(await on.watch.query(find), []);
  const altering = await s.readWhileAltering(on, 'ALTER TABLE promotion DROP CONSTRAINT promotion_no_overlap');
  assert.deepEqual(altering, { open: '55P03', closed: '00000' });
  await on.watch.query('ALTER TABLE promotion DROP CONSTRAINT promotion_no_overlap');
  const adding = await s.readWhileAltering(on, NO_OVERLAP);
  assert.deepEqual(adding, { open: '55P03', closed: '00000' }, '커밋하기 전까지 조회도 막는다');
  await s.checkThenInsert(on);
  const pairs = await on.watch.query(find);
  assert.deepEqual([pairs.length, pairs[0][0]], [1, '7']);
});

test('원고의 세는 쿼리는 끝이 없는 행사까지 세고, 끝난 행사는 뺀다', { skip }, async () => {
  const count = parts(source('상품 행을')).find((x) => x.includes('count(*)'));
  const before = Number(await on.watch.value(count));
  const added = async (period) => {
    await on.watch.query(s.insert(period));
    const now = Number(await on.watch.value(count)) - before;
    await s.reset(on.watch);
    return now;
  };
  assert.deepEqual([await added("'[2020-01-01, 2020-02-01)'"), await added("'[2020-01-01, 2999-01-01)'"), await added("'[2999-01-01, 2999-02-01)'"), await added("'[2020-01-01,)'")], [0, 1, 1, 1]);
  assert.equal(await on.watch.value("SELECT upper(tstzrange('2020-01-01', NULL)) > now() IS NULL"), 't');
});

test('now()는 오래 연 트랜잭션에서 끝난 행사도 할인 중으로 본다', async () => {
  await on.a.query('BEGIN');
  await on.a.query("CREATE TEMP TABLE sale ON COMMIT DROP AS SELECT tstzrange(now() - interval '1 hour', now() + interval '100 ms') AS period");
  await on.a.query('SELECT pg_sleep(0.2)');
  const row = (await on.a.query('SELECT period @> now(), period @> statement_timestamp() FROM sale'))[0];
  await on.a.query('ROLLBACK');
  assert.deepEqual(row, ['t', 'f']);
});

// 원고에서 오류 코드가 나오는 자리를 모두 모은다. 코드 하나를 고치면 그 자리에서 어긋난다.
const places = (value, path = '') => {
  if (typeof value === 'string') return [[path, value]];
  return Object.entries(value).flatMap(([key, x]) => (key === 'sources' ? [] : places(x, `${path}/${key}`)));
};
const CODE = /\b(?:\d{2}[A-Z0-9]\d{2}|0A000)\b(?![,만])/g;

test('원고의 오류 코드와 핵심 숫자는 자리마다 실험 결과와 같다', { skip }, () => {
  const { overlap, overlapExists, deadlock, timeout, foreignKey, sameNull } = got;
  assert.equal(overlap, overlapExists);
  const expected = [
    ['B의 저장은 오류', [overlap]],
    ['EXCLUDE, A 커밋\tA를 기다림', [overlap]],
    ['A의 행사가 확정됐습니다. B는', [overlap]],
    ['기다릴 시간을 정하려면', [timeout]],
    ['안에서는 `EXCLUDE`와 같은 방식', [overlap]],
    ['외래 키에는 가리키던 행을 지울 때', [foreignKey]],
    ['제약을 걸면 앱에는 없던', [overlap]],
    ['const RULE', [overlap]],
    ['그대로 다시 시도하지 않습니다.** 먼저', [overlap]],
    ['이런 상태가 데드락', [deadlock, overlap, deadlock]],
    ['다시 시도할 때는 실패한 문장이', [timeout]],
    ['다시 하면 상대의 결과를', [overlap]],
    ['`55P03`을 받으면', [timeout]],
    ['팀은 `EXCLUDE`를 고르고', [overlapExists]],
    ['안내로 바꾸고 다시 시도하지 않습니다. `', [overlap, deadlock, timeout]],
    ['두 서버가 모두 저장하기 전에', [overlap]],
  ];
  const single = { [overlap]: 2, [deadlock]: 1, [sameNull]: 1 };
  const all = places(chapter()).map(([path, text]) => [path, text, text.match(CODE) ?? []]).filter(([, , codes]) => codes.length);
  const alone = all.filter(([, text, [first]]) => text === first);
  assert.deepEqual(Object.fromEntries(Object.entries(Object.groupBy(alone, ([, text]) => text)).map(([key, list]) => [key, list.length])), single);
  const inText = all.filter((x) => !alone.includes(x));
  for (const [phrase, codes] of expected) {
    const found = inText.filter(([, text]) => text.includes(phrase));
    assert.equal(found.length, 1, `한 곳이어야 함: ${phrase}`);
    assert.deepEqual(found[0][2], codes, found[0][0]);
  }
  assert.deepEqual(inText.filter(([, text]) => !expected.some(([phrase]) => text.includes(phrase))).map(([path, text]) => `${path} ${text}`), []);
  const body = places(chapter()).find(([, text]) => text.includes('인덱스는 생기지 않습니다'))[1];
  assert.deepEqual(body.match(/\d+만 줄/g), Array(2).fill(`${Math.round(got.itemsRead / 10_000)}만 줄`));
  assert.ok(places(chapter()).find(([, text]) => text.includes('이런 상태가 데드락'))[1].includes('기본 1초'));
});
