// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 결과를 다시 확인한다. IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { after, afterEach, before, test } from 'node:test';
import { connect, dataBytes, runFile, startServer, waitFor } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';

const image = process.env.IMAGE ?? 'postgres:19.0-trixie';
const CHAPTER = new URL('../../content/transactions/06-deadlock.json', import.meta.url);
const skip = !existsSync(CHAPTER);
const blocks = () => JSON.parse(readFileSync(CHAPTER, 'utf8')).sections.flatMap((x) => x.blocks);
const source = (title) => blocks().find((x) => x.code?.title.startsWith(title)).code.source;
const says = (sentence) => assert.ok(blocks().some((x) => JSON.stringify(x).includes(sentence)), `원고에 없는 문장: ${sentence}`);
const parts = (text) => text.replace(/^--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const serverLog = () => {
  const { stdout, stderr } = spawnSync('docker', ['logs', server.name], { encoding: 'utf8' });
  return stdout + stderr;
};

const UP = [s.decrease(7), s.decrease(8)];
const DOWN = [s.decrease(8), s.decrease(7)];
let server;
let on;

before(async () => {
  server = await startServer({ name: 'node-pg-tx-deadlock', image, lifetime: 240 });
  runFile(server, 'schema.sql');
  runFile(server, 'load.sql', { product_rows: 2000, order_rows: 1000, promotion_rows: 100 });
  const [a, b, c, watch] = await Promise.all(Array.from({ length: 4 }, () => connect(server)));
  on = { a, b, c, watch };
  await watch.query('CREATE TABLE product_sales (product_id bigint PRIMARY KEY, sold integer NOT NULL)');
});
after(() => {
  if (!server) return;
  console.log('데이터 디렉터리(MB)', Math.round(dataBytes(server) / 1e6));
  server.stop();
});
afterEach(async () => {
  for (const session of [on.a, on.b, on.c]) await session.run('ROLLBACK');
});

test('외래 키가 없으면 항목 저장 뒤의 FOR UPDATE는 데드락이 아니고, 더하면 데드락이다', { skip }, async () => {
  const same = () => s.cross(on, [s.item(), s.lock('FOR UPDATE')], [s.item(), s.lock('FOR UPDATE')]);
  assert.equal(s.outcome(await same()), '둘 다 성공');
  says('외래 키를 빼고 셋째 줄을 다시 하니 둘 다 성공했습니다');
  const share = [s.lock('FOR SHARE'), s.PRICE];
  assert.equal(s.outcome(await s.cross(on, share, share)), '하나가 40P01');
  says('마지막 줄은 **외래 키가 없어도** 데드락입니다');
  runFile(server, 'constraints.sql');
  const r = await same();
  assert.deepEqual([s.outcome(r), r.mutual], ['하나가 40P01', true]);
});

test('반대 순서: 서로를 기다리고, 실패한 쪽이 줄인 재고는 함께 취소된다', async () => {
  const total = () => on.watch.value('SELECT sum(quantity) FROM stock WHERE product_id IN (7, 8)').then(Number);
  const from = await total();
  const r = await s.cross(on, UP, DOWN);
  assert.deepEqual([s.outcome(r), r.mutual, await total()], ['하나가 40P01', true, from - 2]);
  assert.equal(await on.watch.value('SHOW deadlock_timeout'), '1s');
});

test('앱의 오류에는 번호만, 서버 로그에는 기다린 두 문장이 남는다', async () => {
  const { error } = await s.cross(on, UP, DOWN);
  assert.match(error.notices, /blocked by process/);
  assert.match(error.notices, /See server log/);
  assert.doesNotMatch(error.notices, /UPDATE stock/);
  const detail = serverLog().split('deadlock detected').at(-1).split('STATEMENT')[0];
  assert.match(detail, /Process \d+: UPDATE stock .*product_id = 8/);
  assert.match(detail, /Process \d+: UPDATE stock .*product_id = 7/);
});

test('매개변수를 따로 보낸 문장은 로그의 DETAIL에 값 대신 $1로 남는다', async () => {
  const bound = (id) => `UPDATE stock SET quantity = quantity - 1 WHERE product_id = $1 \\bind ${id}\n`;
  assert.equal(s.outcome(await s.cross(on, UP.slice(0, 1).concat(bound(8)), DOWN.slice(0, 1).concat(bound(7)))), '하나가 40P01');
  const detail = serverLog().split('deadlock detected').at(-1).split('STATEMENT')[0];
  assert.equal(detail.match(/Process \d+: UPDATE stock .*product_id = \$1/g).length, 2);
});

test('원고의 실험 표', { skip }, async () => {
  const both = (...steps) => [steps, steps].map((x) => x.map((make) => (typeof make === 'function' ? make() : make)));
  const cases = {
    '재고 7→8, 재고 8→7': [UP, DOWN],
    '둘 다 재고 7→8': [UP, UP],
    '항목 저장→FOR UPDATE': both(s.item, s.lock('FOR UPDATE')),
    '항목 저장→FOR NO KEY UPDATE': both(s.item, s.lock('FOR NO KEY UPDATE')),
    'FOR UPDATE→항목 저장': both(s.lock('FOR UPDATE'), s.item),
    'FOR SHARE→가격 UPDATE': both(s.lock('FOR SHARE'), s.PRICE),
  };
  const rows = blocks().find((x) => x.experiment).experiment.output.split('\n').slice(1).map((l) => l.split('\t'));
  assert.deepEqual(rows.map(([name]) => name), Object.keys(cases));
  for (const [name, expected] of rows) {
    const r = await s.cross(on, ...cases[name]);
    assert.equal(s.outcome(r), expected, name);
    assert.ok(r.waited, `${name}: 뒤의 트랜잭션은 한 번 기다린다`);
    assert.equal(r.mutual, expected === '하나가 40P01', name);
  }
  assert.equal(s.outcome(await s.cross(on, ...both(s.lock('FOR NO KEY UPDATE'), s.item))), '둘 다 성공', '팀이 고친 순서');
});

test('원고의 코드: 재고 문장은 한 행을 고치고, 행 하나의 순서는 겹치면 데드락이다', { skip }, async () => {
  assert.equal((await on.watch.query(`${parts(source('재고를 줄이는'))[0]} RETURNING product_id`)).flat().join(), '7');
  const [begin, insert, lock, commit] = parts(source('행 하나로'));
  assert.deepEqual([begin, commit], ['BEGIN', 'COMMIT']);
  const r = await s.cross(on, [insert, lock], [insert.replace('900201', '900202'), lock]);
  assert.equal(s.outcome(r), '하나가 40P01');
});

test('원고의 Node.js 코드는 장바구니의 순서와 상관없이 번호순으로 보낸다', { skip }, async () => {
  const run = new Function('cart', 'client', `return (async () => { ${source('상품 번호순으로')} })()`);
  const before7 = Number(await on.watch.value('SELECT quantity FROM stock WHERE product_id = 7'));
  const sent = [];
  const client = { query: async (sql, values) => {
    sent.push(values[1]);
    return { rowCount: (await on.b.query(`${sql} RETURNING product_id \\bind ${values.join(' ')}\n`)).length };
  } };
  await run([{ productId: 8, qty: 1 }, { productId: 10, qty: 1 }, { productId: 7, qty: 2 }], client);
  assert.deepEqual(sent, [7, 8, 10]);
  await assert.rejects(run([{ productId: 7, qty: 1_000_000 }, { productId: 8, qty: 1 }], client), /재고가 모자랍니다/);
  assert.deepEqual(sent, [7, 8, 10, 7], '모자라면 다음 상품으로 넘어가지 않는다');
  assert.equal(Number(await on.watch.value('SELECT quantity FROM stock WHERE product_id = 7')), before7 - 2);
});

test('원고의 Node.js 코드는 안전한 정수 범위를 넘는 번호도 같은 순서로 보낸다', { skip }, async () => {
  const run = new Function('cart', 'client', `return (async () => { ${source('상품 번호순으로')} })()`);
  const ids = ['9007199254740992', '9007199254740993'];
  assert.equal(ids[1] - ids[0], 0, '빼면 같다고 나온다');
  for (const cart of [ids, [...ids].reverse()]) {
    const sent = [];
    await run(cart.map((productId) => ({ productId, qty: 1 })), { query: async (_, values) => { sent.push(values[1]); return { rowCount: 1 }; } });
    assert.deepEqual(sent, ids);
  }
});

test('log_error_verbosity가 terse면 서버 로그에 기다린 문장이 남지 않는다', async () => {
  for (const session of [on.a, on.b]) await session.query("SET log_error_verbosity = 'terse'");
  assert.equal(s.outcome(await s.cross(on, UP, DOWN)), '하나가 40P01');
  const last = serverLog().split('deadlock detected').at(-1);
  assert.doesNotMatch(last, /DETAIL|Process \d+: UPDATE/);
  for (const session of [on.a, on.b]) await session.query('RESET log_error_verbosity');
});

test('원고의 표: 한 문장이 잠그는 순서는 목록이 아니라 실행 계획과 행의 자리가 정한다', { skip }, async () => {
  const { a, watch } = on;
  const [any] = parts(source('여러 재고를'));
  const [ordered] = parts(source('번호순으로 먼저'));
  const lists = (sql) => ['{7,8}', '{8,7}'].map((x) => sql.replace(/\{[78],[78]\}/, x));
  const measure = async (sql) => {
    const cells = [];
    for (const one of lists(sql)) cells.push(...(await s.firstLocked(on, one)).map((id) => `${id}번부터`));
    return cells;
  };
  const plan = async (off, name) => {
    await a.query(`RESET enable_indexscan; RESET enable_bitmapscan; SET enable_seqscan = off; SET ${off} = off`);
    assert.match((await a.query(`EXPLAIN ${any}`)).flat().join(' '), new RegExp(name));
  };
  await watch.query('CREATE TABLE stock_copy AS TABLE stock');
  await watch.query('TRUNCATE stock');
  await watch.query('INSERT INTO stock SELECT * FROM stock_copy ORDER BY product_id');
  await watch.query('ANALYZE stock');
  const actual = [];
  await plan('enable_bitmapscan', 'Index Scan');
  actual.push(await measure(any));
  await plan('enable_indexscan', 'Bitmap Heap Scan');
  actual.push(await measure(any));
  await watch.query(s.decrease(7));
  actual.push(await measure(any), await measure(ordered));
  const rows = blocks().find((x) => x.figure?.answers === '이 문장은 어느 행부터 잠글까?').figure.diagram.rows;
  assert.deepEqual(actual, rows.map((r) => r.cells.map((c) => c.text ?? c)));

  // 번호순으로 하나씩 고치는 코드가 7번을 쥔 사이에 한 문장이 8번을 쥐고 7번을 기다린다.
  await on.b.query('BEGIN');
  await on.b.query(s.decrease(7));
  const results = [];
  const sent = [a.run(any).then((r) => results.push(r.code) && r)];
  await s.waiting(watch, a);
  sent.push(on.b.run(s.decrease(8)).then((r) => results.push(r.code) && r));
  await waitFor(() => results.includes('40P01'), '한쪽이 40P01');
  await on.b.run('ROLLBACK');
  await Promise.all(sent);
  await a.query('RESET enable_indexscan; RESET enable_bitmapscan; RESET enable_seqscan');
});

test('여러 줄 ON CONFLICT DO UPDATE는 적은 순서로 잠그고, 순서가 다르면 한 문장끼리도 데드락이다', { skip }, async () => {
  const { a, b, c, watch } = on;
  const [up] = parts(source('판매 수 더하기'));
  const down = up.replace('(7, 1), (8, 1)', '(8, 1), (7, 1)');
  assert.notEqual(up, down);
  await watch.query(up);
  assert.deepEqual(await s.firstLocked(on, up, 'product_sales'), [7]);
  assert.deepEqual(await s.firstLocked(on, down, 'product_sales'), [8]);
  await c.query('BEGIN');
  await c.query('SELECT 1 FROM product_sales WHERE product_id = 7 FOR UPDATE');
  const first = a.run(up);
  await s.waiting(watch, a);
  const second = b.run(down);
  await s.waiting(watch, b);
  await c.query('COMMIT');
  const codes = (await Promise.all([first, second])).map((r) => r.code);
  assert.equal(s.outcome({ codes }), '하나가 40P01');
});

test('아직 없는 키를 엇갈려 저장해도 데드락이다', async () => {
  const put = (id) => `INSERT INTO product_sales VALUES (${id}, 1)`;
  assert.equal(s.outcome(await s.cross(on, [put(101), put(102)], [put(102), put(101)])), '하나가 40P01');
});

const SHORT = 300;
// 반대 순서로 하나씩 쥔 뒤 서로의 행을 원한다. 둘째는 gap만큼 늦게 기다리기 시작한다.
const crossWithLimit = async (gap) => {
  const { a, b } = on;
  for (const [session, id] of [[a, 7], [b, 8]]) {
    await session.query('BEGIN');
    await session.query(`SET LOCAL lock_timeout = '${SHORT}ms'`);
    await session.query(s.decrease(id));
  }
  const first = a.run(s.decrease(8));
  if (gap) await s.waiting(on.watch, a);
  if (gap) await pause(gap);
  const second = b.run(s.decrease(7));
  // 실패한 트랜잭션은 롤백을 보내기 전에 이미 락을 놓는다.
  const codes = (await Promise.all([first, second])).map((r) => r.code);
  for (const session of [a, b]) await session.query('ROLLBACK');
  return codes;
};

test('lock_timeout이 deadlock_timeout보다 짧으면 40P01 대신 55P03이고 deadlocks에 더해지지 않는다', { skip }, async () => {
  const count = async () => {
    await pause(1200);
    return Number(await on.c.value('SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()'));
  };
  const from = await count();
  assert.deepEqual(await crossWithLimit(100), ['55P03', '00000'], '먼저 기다린 쪽만 실패한다');
  says(`${SHORT / 1000}초로 두고 재고를 반대 순서로 줄이니 \`40P01\`은 나지 않았습니다. **먼저 기다린 주문만** \`55P03\``);
  const together = await crossWithLimit(0);
  assert.ok(together.includes('55P03') && !together.includes('40P01'), `거의 동시: ${together}`);
  says('거의 같은 순간에 기다리기 시작하면 둘 다 `55P03`을 받기도 합니다');
  await on.watch.query('SELECT 1');
  assert.equal(await count(), from);
});

test('원고의 진단: deadlocks는 데드락이 나면 늘고, 나지 않으면 그대로다', { skip }, async () => {
  const query = blocks().find((x) => x.steps).steps[3].look.match(/`(SELECT .*?);`/)[1];
  const read = async () => Number((await on.c.query(query))[0][0]);
  const from = await read();
  await pause(1200);
  assert.equal(await read(), from);
  await s.cross(on, UP, DOWN);
  await on.a.query('SELECT 1');
  await waitFor(async () => (await read()) === from + 1, 'deadlocks가 하나 늘어남');
});

test('실패한 트랜잭션을 처음부터 다시 실행하면 성공한다', async () => {
  const r = await s.cross(on, UP, DOWN);
  const loser = r.codes[0] === '40P01' ? on.a : on.b;
  await loser.query('BEGIN');
  for (const sql of UP) await loser.query(sql);
  assert.equal((await loser.run('COMMIT')).code, '00000');
});

test('한쪽 연결이 쉬고 있으면 deadlock_timeout이 지나도 40P01이 나지 않는다', async () => {
  const { a, b, watch } = on;
  await a.query('BEGIN');
  await a.query(s.decrease(7));
  let code;
  const sent = b.run(s.decrease(7)).then((r) => { code = r.code; });
  await s.waiting(watch, b);
  await pause(2500);
  assert.equal(code, undefined);
  assert.equal(await watch.value(`SELECT state FROM pg_stat_activity WHERE pid = ${a.pid}`), 'idle in transaction');
  await a.query('COMMIT');
  await sent;
  assert.equal(code, '00000');
});
