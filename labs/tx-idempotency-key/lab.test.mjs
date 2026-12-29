// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 결과를 다시 확인한다. IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { after, afterEach, before, test } from 'node:test';
import { connect, dataBytes, runFile, startServer } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';

const image = process.env.IMAGE ?? 'postgres:19.0-trixie';
const is19 = image.includes(':19');
const CHAPTER = new URL('../../content/transactions/07-idempotency-key.json', import.meta.url);
const skip = !existsSync(CHAPTER);
const chapter = () => JSON.parse(readFileSync(CHAPTER, 'utf8'));
const blocks = () => chapter().sections.flatMap((x) => x.blocks);
const source = (title) => blocks().find((x) => x.code?.title.startsWith(title)).code.source;
const says = (sentence) => assert.ok(JSON.stringify(chapter()).includes(sentence), `원고에 없는 문장: ${sentence}`);
const COUNT = ['0', '한', '두'];
const parts = (text) => text.split(';').map((x) => x.replace(/^--.*$/gm, '').trim()).filter(Boolean);

const CONSTRAINT = 'ALTER TABLE order_request ADD CONSTRAINT order_request_key UNIQUE (customer_id, idem_key)';
const DROP = 'ALTER TABLE order_request DROP CONSTRAINT IF EXISTS order_request_key';
let server;
let on;
const got = {};
const code = async (sql) => (await on.watch.run(sql)).code;
const runAll = async (session, statements) => {
  const results = [];
  for (const one of statements) results.push(await session.run(one));
  return results;
};

before(async () => {
  server = await startServer({ name: 'node-pg-tx-idempotency-key', image, lifetime: 180 });
  runFile(server, 'schema.sql', { tables: 'orders' });
  const [a, b, watch] = await Promise.all([connect(server), connect(server), connect(server)]);
  on = { a, b, watch };
  for (const one of parts(readFileSync(new URL('./setup.sql', import.meta.url), 'utf8'))) await watch.query(one);
});
after(() => {
  if (!server) return;
  console.log('데이터 디렉터리(MB)', Math.round(dataBytes(server) / 1e6));
  server.stop();
});
afterEach(() => s.reset(on.watch));

test('제약이 없으면 둘 다 0줄을 보고 주문이 두 건 남는다', async () => {
  for (const begin of [s.RC, s.RR]) {
    const result = await s.checkThenInsert(on, begin);
    assert.deepEqual(result, { seen: [0, 0], codes: ['00000', '00000'], keys: 2, orders: [s.FIRST, s.SECOND] });
    if (begin === s.RR) says(`REPEATABLE READ로 올려도 ${COUNT[result.orders.length]} 건이 저장됐습니다`);
    await s.reset(on.watch);
  }
});

test('첫째가 커밋하지 않은 키는 조회에 나오지 않고, 0줄에 건 FOR UPDATE는 막지 못한다', async () => {
  await on.a.query('BEGIN');
  await on.a.query(s.plain(s.FIRST));
  assert.deepEqual(await on.b.query(`${s.FIND} FOR UPDATE`), []);
  await on.a.query('ROLLBACK');
});

test('제약이 없으면 충돌 대상을 적은 문장은 42P10이고, 중복이 있으면 제약을 만들지 못한다', async () => {
  assert.equal(await code(s.nothing(1)), '42P10');
  await s.checkThenInsert(on);
  assert.equal(await code(CONSTRAINT), '23505');
});

test('원고의 중복 찾기는 중복만 돌려준다', { skip }, async () => {
  const [find] = parts(source('같은 키로 저장된'));
  assert.deepEqual(await on.watch.query(find), []);
  await on.watch.query(s.plain(s.FIRST));
  assert.deepEqual(await on.watch.query(find), []);
  await on.watch.query(s.plain(s.SECOND));
  assert.deepEqual(await on.watch.query(find), [['42', s.KEY, '2', '{900001,900002}']]);
});

test('원고의 문제 코드는 그대로 실행되고, 두 번 겹치면 키가 두 줄이다', { skip }, async () => {
  const [begin, find, insert, commit] = parts(source('문제가 된'));
  for (const session of [on.a, on.b]) assert.deepEqual(await runAll(session, [begin, find]).then((r) => r.map((x) => x.rows.length)), [0, 0]);
  for (const session of [on.a, on.b]) assert.deepEqual((await runAll(session, [insert, commit])).map((x) => x.code), ['00000', '00000']);
  assert.equal((await s.left(on.watch)).keys, 2);
});

const register = () => runAll(on.watch, parts(source('인덱스를 제약으로'))).then((r) => r.map((x) => x.code));
const DONE = ['00000', '00000', '00000', '00000'];

test('원고의 제약 두 가지는 모두 만들어진다', { skip }, async () => {
  assert.equal(await code(parts(source('유니크 인덱스를 먼저'))[0]), '00000');
  assert.deepEqual(await register(), DONE);
  await on.watch.query(DROP);
  assert.equal(await code(source('같은 키를 하나만').replace(/;$/, '')), '00000');
});

test('원고의 다시 만들기: 중복이 있으면 쓸 수 없는 인덱스가 남아 막히고, 지우고 처음부터 하면 된다', async () => {
  const [index] = parts(source('유니크 인덱스를 먼저'));
  const [drop] = parts(source('실패한 인덱스를'));
  const valid = () => on.watch.query("SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass('order_request_key')");
  await on.watch.query(DROP);
  await s.checkThenInsert(on);
  assert.deepEqual([await code(index), await valid()], ['23505', [['f']]]);
  const asConstraint = (await register())[2];
  await on.watch.query(`DELETE FROM order_request WHERE order_id = ${s.SECOND}`);
  const again = await code(index);
  says(`제약으로 바꿀 수 없고(\`${asConstraint}\`), 만드는 문장을 다시 보내도 같은 이름이 있어 \`${again}\`로`);
  assert.deepEqual([await code(drop), await valid()], ['00000', []]);
  assert.deepEqual([await code(index), await register(), await valid()], ['00000', DONE, [['t']]]);
  assert.equal(await code(s.plain(s.SECOND)), '23505');
  assert.equal((await runAll(on.a, ['BEGIN', index, 'ROLLBACK']))[1].code, '25001', '트랜잭션 안에서는 쓸 수 없다');
});

test('제약으로 등록할 때는 ACCESS EXCLUSIVE가 필요하고, 못 얻으면 55P03이며 인덱스는 남아 다시 하면 된다', { skip }, async () => {
  await on.watch.query(DROP);
  await on.watch.query(parts(source('유니크 인덱스를 먼저'))[0]);
  await on.a.query('BEGIN');
  await on.a.query(s.FIND);
  assert.deepEqual((await runAll(on.watch, parts(source('인덱스를 제약으로')).slice(0, 3))).map((x) => x.code), ['00000', '00000', '55P03']);
  assert.deepEqual([await code('SELECT 1'), await code('ROLLBACK')], ['25P02', '00000'], '롤백해야 다시 쓸 수 있다');
  says('2초 안에 락을 얻지 못하면 `55P03`이 나고 트랜잭션은 실패 상태가 됩니다');
  await on.a.query('COMMIT');
  const [begin, limit, alter, commit] = parts(source('인덱스를 제약으로'));
  await runAll(on.watch, [begin, limit, alter]);
  const mode = "SELECT count(*) FROM pg_locks WHERE relation = 'order_request'::regclass AND mode = 'AccessExclusiveLock' AND granted";
  assert.equal(await on.watch.value(mode), '1');
  await on.watch.query(commit);
  assert.equal(await on.watch.value("SELECT count(*) FROM pg_constraint WHERE conname = 'order_request_key'"), '1');
});

test('만드는 중에도 indisvalid는 f이고, 마지막 단계에서 실패한 유니크 인덱스는 중복을 막는다', { skip }, async () => {
  const [index] = parts(source('유니크 인덱스를 먼저'));
  const state = async () => (await on.watch.query(`SELECT (SELECT indisvalid FROM pg_index WHERE indexrelid = 'order_request_key'::regclass),
    (SELECT count(*) FROM pg_stat_progress_create_index)`))[0];
  await on.watch.query(DROP);
  await on.a.query(s.RR);
  await on.a.query('SELECT 1 FROM orders LIMIT 1');
  await on.b.query("SET lock_timeout = '3s'");
  const creating = on.b.run(index);
  await s.waitingState(on.watch, on.b);
  assert.deepEqual(await state(), ['f', '1'], '만드는 중');
  assert.equal((await creating).code, '55P03');
  await on.b.query('RESET lock_timeout');
  assert.deepEqual(await state(), ['f', '0'], '실패');
  assert.deepEqual([await code(s.plain(s.FIRST)), await code(s.plain(s.SECOND))], ['00000', '23505']);
  await on.a.query('COMMIT');
  await on.watch.query(parts(source('실패한 인덱스를'))[0]);
  await on.watch.query('DELETE FROM order_request');
  assert.deepEqual([await code(index), await register()], ['00000', DONE]);
});

test('원고의 표: 둘째는 늘 첫째를 기다리고, 주문은 한 건이다', { skip }, async () => {
  const rows = [];
  for (const [label, statement] of [['DO NOTHING', s.nothing], ['보통의 INSERT', s.plain]])
    for (const [level, begin] of [['READ COMMITTED', s.RC], ['REPEATABLE READ', s.RR]]) {
      const cells = [];
      for (const end of ['COMMIT', 'ROLLBACK']) {
        const r = await s.insertWhileOpen(on, { begin, statement, end: () => on.a.query(end) });
        assert.ok(r.blockedByFirst);
        assert.deepEqual([r.waiting.state, r.waiting.event], ['active', 'transactionid']);
        assert.deepEqual([r.keys, r.orders], [1, [end === 'COMMIT' ? s.FIRST : s.SECOND]]);
        cells.push(r.saved ? '저장됨' : r.code === '00000' ? `${r.rows}줄` : r.code);
        got[`${label} ${level} ${end}`] = r;
        await s.reset(on.watch);
      }
      rows.push([label, level, ...cells]);
    }
  const written = blocks().find((x) => x.experiment).experiment.output.split('\n').slice(1).map((l) => l.split('\t'));
  assert.deepEqual(written, rows);
  assert.deepEqual(got['DO NOTHING READ COMMITTED COMMIT'].after, [s.FIRST], '새 문장은 첫째의 주문을 찾는다');
  says(`모두 \`${got['보통의 INSERT READ COMMITTED COMMIT'].after}\`로 거절됩니다`);
});

test('첫째의 연결이 끊기면 롤백과 같다', async () => {
  const a = await connect(server);
  const end = () => on.watch.query(`SELECT pg_terminate_backend(${a.pid})`);
  const r = await s.insertWhileOpen({ ...on, a }, { end });
  assert.deepEqual([r.saved, r.orders], [true, [s.SECOND]]);
});

test('조회 뒤 저장하는 코드도 제약이 있으면 늦은 쪽이 23505다', async () => {
  const r = await s.checkThenInsert(on);
  assert.deepEqual([r.seen, r.codes, r.orders], [[0, 0], ['00000', '23505'], [s.FIRST]]);
});

test('INSERT와 SELECT를 한 문장으로 합치면 겹친 둘째는 양쪽 모두 0줄이다', async () => {
  const merged = `WITH put AS (${s.nothing(s.SECOND)}) SELECT order_id FROM put UNION ALL ${s.FIND}`;
  const overlapped = await s.commitWhileWaiting(on, s.nothing(s.FIRST), merged);
  assert.equal(overlapped.code, '00000');
  says(`**양쪽 모두 ${overlapped.rows.length}줄**`);
  assert.deepEqual(await on.b.query(merged), [[String(s.FIRST)]], '겹치지 않으면 찾는다');
});

test('0줄을 받은 뒤 키가 지워지면 조회도 0줄이다', async () => {
  await on.b.query(s.RC);
  const { rows } = await s.commitWhileWaiting(on, s.nothing(s.FIRST), s.nothing(s.SECOND));
  await on.watch.query('DELETE FROM order_request');
  assert.deepEqual([rows, await on.b.query(s.FIND)], [[], []]);
  await on.b.query('COMMIT');
});

// pg의 client처럼 결과의 줄 수를 돌려주고, 오류는 code와 constraint를 붙여 던진다. beforeCommit은 겹치는 순간을 만든다.
const client = (session, beforeCommit = () => {}) => ({ query: async (sql) => {
  if (sql === 'COMMIT') await beforeCommit();
  const { code: failed, message, rows } = await session.run(sql);
  if (failed !== '00000') throw Object.assign(new Error(message), { code: failed, constraint: message.match(/constraint "(\w+)"/)?.[1] });
  return { rows, rowCount: rows.length };
} });
const own = (title, order) => parts(source(title))[0].replace('900002', order);
const helpers = {
  saveKey: (c, { id }) => c.query(own('키를 먼저 저장해', id)),
  insertKey: (c, { id }) => c.query(own('키를 먼저 저장해', id).replace(/ON CONFLICT[^]*$/, '')),
  saveOrder: async (c, { id }) => { await c.query(s.saveOrder(id)); return id; },
  findOrder: async (c) => Number((await c.query(own('0줄을 받은'))).rows[0][0]),
};
const load = (title, name) => new Function(...Object.keys(helpers), `${source(title)}\nreturn ${name};`)(...Object.values(helpers));
const inTransaction = (work) => async (c, req) => {
  await c.query('BEGIN');
  const id = await work(c, req);
  await c.query('COMMIT');
  return id;
};
const overlap = async (work) => {
  let second;
  const first = await work(client(on.a, async () => {
    second = work(client(on.b), { id: s.SECOND });
    await s.waitingState(on.watch, on.b);
  }), { id: s.FIRST });
  return [first, await second];
};

test('원고의 두 함수: 겹쳐도, 나중에 다시 와도 앞의 번호를 돌려주고 주문은 하나다', { skip }, async () => {
  for (const work of [load('키와 주문을 한', 'placeOrder'), inTransaction(load('중복 오류 뒤에', 'saveOrFind'))]) {
    assert.deepEqual(await overlap(work), [s.FIRST, s.FIRST]);
    assert.equal(await work(client(on.b), { id: s.SECOND }), s.FIRST, '커밋된 뒤에 다시 온 요청');
    assert.deepEqual(await s.left(on.watch), { keys: 1, orders: [s.FIRST] });
    await s.reset(on.watch);
  }
  says(`두 요청이 돌려준 주문 번호는 모두 ${s.FIRST}이었습니다`);
});

test('원고의 두 함수: 다른 제약의 23505는 앞의 주문으로 다루지 않고 오류로 올린다', { skip }, async () => {
  await on.watch.query(s.saveOrder(s.FIRST));
  await assert.rejects(load('키와 주문을 한', 'placeOrder')(client(on.a), { id: s.FIRST }), { code: '23505' });
  assert.equal((await s.left(on.watch)).keys, 0, '키도 함께 롤백된다');
  const elsewhere = { query: async (sql) => { if (sql.startsWith('INSERT')) throw Object.assign(new Error(), { code: '23505', constraint: 'other_key' }); } };
  await assert.rejects(load('중복 오류 뒤에', 'saveOrFind')(elsewhere, { id: s.FIRST }), { constraint: 'other_key' });
});

test('줄 수를 보지 않고 두 INSERT를 이어 보내면 키는 하나인데 주문은 둘이다', { skip }, async () => {
  for (const id of [s.FIRST, s.SECOND]) await runAll(on.a, ['BEGIN', own('키를 먼저 저장해', id), s.saveOrder(id), 'COMMIT']);
  assert.deepEqual(await s.left(on.watch), { keys: 1, orders: [s.FIRST, s.SECOND] });
});

test('REPEATABLE READ: 40001 뒤에 처음부터 다시 하면 0줄이고 앞의 주문이 보인다', async () => {
  const r = await s.insertWhileOpen(on, { begin: s.RR });
  assert.equal(r.code, '40001');
  await on.b.query(s.RR);
  assert.deepEqual([await on.b.query(s.nothing(s.SECOND)), await on.b.query(s.FIND)], [[], [[String(s.FIRST)]]]);
  await on.b.query('COMMIT');
});

test('저장점으로 되돌아가면 READ COMMITTED에서만 첫째의 키가 보인다', async () => {
  const first = [String(s.FIRST)];
  assert.deepEqual(await s.recover(on, s.RC), { code: '23505', broken: '25P02', same: first, fresh: first });
  await s.reset(on.watch);
  assert.deepEqual(await s.recover(on, s.RR), { code: '23505', broken: '25P02', same: [], fresh: first });
});

test('키만 먼저 커밋하면 없는 주문을 안내하고, 주문을 먼저 넣고 0줄을 놓치면 주문이 두 건이다', async () => {
  await on.a.query(s.nothing(s.FIRST));
  assert.deepEqual([await on.b.query(s.nothing(s.SECOND)), await on.b.query(s.FIND)], [[], [[String(s.FIRST)]]]);
  assert.deepEqual((await s.left(on.watch)).orders, []);
  await s.reset(on.watch);
  const last = await s.orderFirst(on);
  assert.deepEqual(last, { rows: 0, keys: 1, orders: [s.FIRST, s.SECOND] });
  says(`키는 ${COUNT[last.keys]} 줄인데 주문은 ${COUNT[last.orders.length]} 건`);
});

test('범위: 다른 고객의 같은 키는 따로 저장된다', async () => {
  await on.a.query(s.plain(s.FIRST));
  assert.equal(await code(s.plain(s.SECOND).replace('VALUES (42', 'VALUES (43')), '00000');
});

test('advisory lock: 트랜잭션 단위는 롤백에 풀리고 세션 단위는 남는다', { skip }, async () => {
  const [begin, lock, commit] = parts(source('고객마다 한 번에'));
  await runAll(on.a, [begin, lock]);
  await on.b.query(begin);
  const second = on.b.run(lock);
  assert.equal((await s.waitingState(on.watch, on.b)).event, 'advisory');
  await on.a.query(s.plain(s.FIRST));
  await on.a.query(commit);
  assert.equal((await second).code, '00000');
  assert.equal((await on.b.query(s.FIND)).length, 1, '차례를 얻고 조회하면 보인다');
  await on.b.query('COMMIT');
  await s.reset(on.watch);
  await runAll(on.a, [begin, lock]);
  await on.b.query(s.RR);
  const late = on.b.run(lock);
  await s.waitingState(on.watch, on.b);
  await runAll(on.a, [s.plain(s.FIRST), commit]);
  await late;
  assert.equal((await on.b.query(s.FIND)).length, 0, 'REPEATABLE READ에서는 락을 얻어도 앞의 결과가 안 보인다');
  await on.b.query('COMMIT');
  const free = (kind) => on.b.value(`SELECT ${kind}(7, 42)`);
  await runAll(on.a, ['BEGIN', 'SELECT pg_advisory_lock(7, 42)', 'ROLLBACK']);
  assert.equal(await free('pg_try_advisory_xact_lock'), 'f');
  await on.a.query('SELECT pg_advisory_unlock(7, 42)');
  await runAll(on.a, ['BEGIN', 'SELECT pg_advisory_xact_lock(7, 42)']);
  assert.equal(await free('pg_try_advisory_xact_lock'), 'f', '트랜잭션을 열어 두면 남는다');
  await on.a.query('ROLLBACK');
  assert.equal(await free('pg_try_advisory_xact_lock'), 't');
  assert.equal(await code('SELECT pg_advisory_xact_lock(7, 42::bigint)'), '42883', '번호 둘은 integer여야 한다');
});

test('DO UPDATE는 값이 같아도 새 행 버전을 만들고, DO SELECT는 만들지 않는다', async () => {
  await on.a.query(s.nothing(s.FIRST));
  const place = () => on.a.value('SELECT ctid FROM order_request');
  const start = await place();
  if (is19) {
    assert.deepEqual(await on.a.query(s.select(s.SECOND)), [[String(s.FIRST)]]);
    assert.equal(await place(), start);
  }
  const update = `${s.plain(s.SECOND)} ON CONFLICT (customer_id, idem_key) DO UPDATE SET idem_key = excluded.idem_key RETURNING order_id`;
  assert.deepEqual(await on.a.query(update), [[String(s.FIRST)]]);
  assert.notEqual(await place(), start);
});

test('DO SELECT도 첫째를 기다리고 REPEATABLE READ에서는 40001이다', { skip: !is19 }, async () => {
  const run = async (begin) => {
    await on.b.query(begin);
    const r = await s.commitWhileWaiting(on, s.nothing(s.FIRST), s.select(s.SECOND));
    await on.b.query('ROLLBACK');
    await s.reset(on.watch);
    return [r.code, r.rows.flat()];
  };
  assert.deepEqual(await run(s.RC), ['00000', [String(s.FIRST)]]);
  assert.deepEqual(await run(s.RR), ['40001', []]);
});

test('lock_timeout은 기본값이 0이고, 넘기면 55P03이다', async () => {
  assert.equal(await on.watch.value("SELECT boot_val FROM pg_settings WHERE name = 'lock_timeout'"), '0');
  await on.a.query('BEGIN');
  await on.a.query(s.nothing(s.FIRST));
  await on.b.query("SET lock_timeout = '200ms'");
  assert.equal((await on.b.run(s.nothing(s.SECOND))).code, '55P03');
  await on.b.query('RESET lock_timeout');
  await on.a.query('ROLLBACK');
});

test('원고의 진단: 정상일 때는 비어 있고, 겹치면 첫째를 가리킨다', { skip }, async () => {
  const [find] = parts(source('기다리는 연결과'));
  await on.a.query('BEGIN');
  await on.a.query(s.nothing(s.FIRST));
  assert.deepEqual(await on.watch.query(find), [], '열어 두기만 한 트랜잭션은 지목하지 않는다');
  const second = on.b.run(s.nothing(s.SECOND));
  await s.waitingState(on.watch, on.b);
  const [row, ...others] = await on.watch.query(find);
  assert.deepEqual([row[0], row[1], row[3], row[4], others.length], [on.b.pid, 'transactionid', on.a.pid, 'idle in transaction', 0]);
  await on.a.query('ROLLBACK');
  await second;
  const look = blocks().find((x) => x.steps).steps[1].look.match(/`(SELECT [^`]+);`/)[1];
  const indexes = Object.fromEntries((await on.watch.query(look)).map(([name, unique, valid]) => [name, unique + valid]));
  assert.deepEqual(indexes, { order_request_lookup: 'ft', order_request_key: 'tt' });
});

test('원고의 오류 코드는 모두 실험에서 나온 것이다', { skip }, () => {
  const text = JSON.stringify(blocks().filter((x) => !x.code)) + JSON.stringify(chapter().explain) + JSON.stringify(chapter().practice);
  const codes = [...new Set(text.match(/(?<![\w-])(?:\d{2}[0-9A-Z]\d{2})(?![\w])/g))].sort();
  assert.deepEqual(codes, ['23505', '25P02', '40001', '42P07', '55000', '55P03']);
});
