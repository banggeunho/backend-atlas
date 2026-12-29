// 사용: node --test lab.test.mjs : 두 컨테이너를 띄워 원고의 결과와 SQL을 다시 확인한다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { after, before, beforeEach, test } from 'node:test';
import { connect, dataBytes, waitFor } from '../pg-common/pg.mjs';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const RUNS = process.env.RUNS ?? '10';
const compose = (...args) =>
  execFileSync('docker', ['compose', '--profile', 'load', ...args], {
    cwd: HERE, encoding: 'utf8', timeout: 240_000, env: { ...process.env, RUNS }, stdio: ['ignore', 'pipe', 'pipe'],
  });
const server = { name: 'node-pg-tx-lost-update-db' };
const chapter = JSON.parse(readFileSync(new URL('../../content/transactions/02-lost-update.json', import.meta.url), 'utf8'));
const blocks = chapter.sections.flatMap((x) => x.blocks);
const source = (title) => blocks.find((x) => x.code?.title === title).code.source;
const parts = (text) => text.replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean);

const CONDITIONAL = '조건부 UPDATE (Node.js, pg)';
const PESSIMISTIC = '비관적 락 (Node.js, pg)';
const OPTIMISTIC = '낙관적 락 (Node.js, pg)';
const READ = 'SELECT quantity, version FROM stock WHERE product_id = $1';
const bind = (sql, values = []) => sql.replace(/\$(\d+)/g, (_, n) => String(Number(values[n - 1])));
const columnsOf = (sql) => sql.match(/^\s*SELECT\s+([\w, ]+?)\s+FROM/)?.[1].split(/,\s*/) ?? [];
const toObject = (columns, row) => Object.fromEntries(columns.map((name, i) => [name, Number(row[i])]));
// psql 연결을 pg의 client처럼 감싼다. 바뀐 행 수는 RETURNING으로 센다.
const clientOf = (db) => ({
  query: async (sql, values) => {
    const changes = /^\s*UPDATE/.test(sql);
    const rows = await db.query(`${bind(sql, values)}${changes ? ' RETURNING 1' : ''}`);
    return { rows: rows.map((row) => toObject(columnsOf(sql), row)), rowCount: rows.length };
  },
});
class SoldOut extends Error {}
const saveOrder = (client, id) => client.query('INSERT INTO orders (product_id) VALUES ($1)', [id]);
const readStock = async (client, id) => (await client.query(READ, [id])).rows[0];
// 원고의 함수를 그대로 불러온다. 곁에 있는 함수는 끼워 넣을 수 있다.
const bookCode = (title, names, helpers = {}) =>
  runInNewContext(`${source('성공하면 커밋하고, 아니면 모두 취소하기 (Node.js, pg)')}\n${source(title)}\n({ ${names} })`, { SoldOut, saveOrder, readStock, ...helpers });

let on;
let results;
before(async () => {
  try {
    compose('up', '-d', '--wait', 'db');
    const output = compose('run', '--rm', '--build', 'load');
    console.log(output);
    results = output.split('\n').map((l) => l.split('\t')).filter((l) => l.length === 6 && l[0] !== '방법');
    const [a, b, watch] = await Promise.all([connect(server), connect(server), connect(server)]);
    on = { a, b, watch };
  } catch (error) {
    compose('down', '-v', '--rmi', 'local');
    throw error;
  }
});
after(() => {
  try {
    console.log(`디스크 ${Math.round(dataBytes(server) / 1024 ** 2)}MiB`);
  } finally {
    compose('down', '-v', '--rmi', 'local');
  }
});
beforeEach(async () => {
  await on.watch.query('TRUNCATE stock, orders');
  await on.watch.query('INSERT INTO stock VALUES (1, 10, 1), (2, 10, 1)');
});

const left = () => on.watch.value('SELECT quantity FROM stock WHERE product_id = 1').then(Number);
const waitBlocked = (waiting, holder) =>
  waitFor(async () => (await on.watch.value(`SELECT pg_blocking_pids(${waiting.pid})`)) === `{${holder.pid}}`, '락 대기');
const range = (values) => (Math.min(...values) === Math.max(...values) ? `${values[0]}` : `${Math.min(...values)}~${Math.max(...values)}`);
const column = (name, index) => results.filter((r) => r[0] === name).map((r) => Number(r[index]));

test('그냥 읽고 쓰면 200건이 모두 팔리고 재고가 남는다. 네 해법은 정확히 100건이다', () => {
  const [plain, ...safe] = [...new Set(results.map((r) => r[0]))];
  assert.equal(results.length, 5 * Number(RUNS));
  assert.equal(range(column(plain, 1)), '200');
  assert.ok(column(plain, 3).every((gap) => gap > 100));
  assert.equal(safe.length, 4);
  for (const name of safe) assert.deepEqual([1, 2, 3, 4].map((i) => range(column(name, i))), ['100', '0', '0', '100'], name);
  for (const name of [plain, ...safe]) console.log(name, [1, 2, 3, 4, 5].map((i) => range(column(name, i))).join('\t'));
});

const LABELS = { 'FOR UPDATE': '비관적 락', '버전 컬럼': '낙관적 락' };
const experiment = () => blocks.find((x) => x.experiment).experiment;
const bounds = (cell) => {
  const [low, high = low] = cell.replaceAll(',', '').split('~').map(Number);
  return [low, high];
};
const shownRows = () => Object.fromEntries(experiment().output.split('\n').slice(1).map((l) => l.split('\t')).map(([name, ...cells]) => [name, cells.map(bounds)]));

// 실행마다 달라지는 값은 합격 기준으로 좁히지 않는다. 처음 재고의 10%보다 멀어지면 원고의 표현을 다시 본다.
const FAR = 10;
test('원고의 표: 늘 같은 값은 그대로이고, 달라지는 값은 범위에서 크게 벗어나지 않는다', () => {
  const rows = shownRows();
  const names = [...new Set(results.map((r) => r[0]))];
  assert.deepEqual(Object.keys(rows), names.map((name) => LABELS[name] ?? name));
  for (const name of names)
    [1, 2, 3].forEach((index, i) => {
      const [low, high] = rows[LABELS[name] ?? name][i];
      const slack = low === high ? 0 : FAR;
      assert.ok(column(name, index).every((v) => v >= low - slack && v <= high + slack), `${name} ${i}: ${column(name, index)}`);
    });
});

test('원고의 숫자끼리 맞는다: 어긋남은 팔림 + 남음 - 100이고, 줄어든 수는 100 - 남음이다', () => {
  for (const [name, [sold, remain, gap]] of Object.entries(shownRows()))
    assert.deepEqual(gap, remain.map((n, i) => sold[i] + n - 100), name);
  const [low, high] = Object.values(shownRows())[0][1];
  assert.deepEqual(bounds(experiment().reading.match(/재고는 (\d+~\d+)개만/)[1]), [100 - high, 100 - low]);
  assert.ok(high - low <= FAR);
});

test('재시도는 기다리는 방법에는 없고, 다시 하는 방법에는 많다', () => {
  const rows = shownRows();
  for (const name of new Set(results.map((r) => r[0]))) {
    const [, high] = rows[LABELS[name] ?? name][3];
    if (high === 0) assert.equal(range(column(name, 5)), '0', name);
    else assert.ok(column(name, 5).every((v) => v > 1000 && v <= 1900), `${name}: ${column(name, 5)}`);
  }
});

test('문제가 되는 코드: 둘 다 10을 읽고 9를 저장해 재고가 9로 남는다', async () => {
  const [begin, read, write, order, commit] = parts(source('문제가 되는 코드'));
  for (const db of [on.a, on.b]) {
    await db.query(begin);
    assert.deepEqual(await db.query(read), [['10']]);
  }
  for (const db of [on.a, on.b]) for (const sql of [write, order, commit]) await db.query(sql);
  assert.deepEqual([await left(), await on.watch.value('SELECT count(*) FROM orders')], [9, '2']);
});

// 첫째가 고친 채 열어 두고, 둘째가 같은 행에서 기다리는 것을 확인한 뒤 첫째를 끝낸다.
const updateTogether = async ({ update, level = 'READ COMMITTED', end }) => {
  await on.watch.query('UPDATE stock SET quantity = 10, version = 1');
  await on.b.query(`BEGIN ISOLATION LEVEL ${level}`);
  await on.b.query('SELECT * FROM stock');
  await on.a.query('BEGIN');
  await on.a.query(update);
  const pending = on.b.run(`${update} RETURNING quantity`);
  await waitBlocked(on.b, on.a);
  await on.a.query(end);
  const { code, rows } = await pending;
  await on.b.query(code === '00000' ? 'COMMIT' : 'ROLLBACK');
  return [code, rows.length, await left()];
};

test('겹친 저장: 첫째가 커밋하면 방법마다 다르고, 롤백하면 모두 둘째가 저장한다', async () => {
  const conditional = bind(bookCode(CONDITIONAL, 'TAKE').TAKE, [1]);
  const version = bind(bookCode(OPTIMISTIC, 'SAVE').SAVE, [1, 9, 1]);
  const rr = { update: 'UPDATE stock SET quantity = 9 WHERE product_id = 1', level: 'REPEATABLE READ' };
  for (const [options, committed] of [[{ update: conditional }, ['00000', 1, 8]], [{ update: version }, ['00000', 0, 9]], [rr, ['40001', 0, 9]]]) {
    assert.deepEqual(await updateTogether({ ...options, end: 'COMMIT' }), committed);
    assert.deepEqual(await updateTogether({ ...options, end: 'ROLLBACK' }), ['00000', 1, 9]);
  }
});

test('조건부 UPDATE: 재고가 없으면 0행이고, 음수는 CHECK가 막는다', async () => {
  const update = bind(bookCode(CONDITIONAL, 'TAKE').TAKE, [1]);
  await on.watch.query('UPDATE stock SET quantity = 0');
  assert.deepEqual(await on.a.query(`${update} RETURNING quantity`), []);
  assert.equal((await on.a.run('UPDATE stock SET quantity = -1')).code, '23514');
});

const state = async () => [await left(), Number(await on.watch.value('SELECT count(*) FROM orders'))];
const failOrder = (client) => client.query('INSERT INTO orders (product_id) VALUES (NULL)');
const prepare = async (quantity) => {
  await on.watch.query('TRUNCATE orders');
  await on.watch.query(`UPDATE stock SET quantity = ${quantity}, version = 1`);
};
const isClosed = async (db) => (await on.watch.value(`SELECT state FROM pg_stat_activity WHERE pid = ${db.pid}`)) === 'idle';
const EXAMPLES = [[CONDITIONAL, 'sell'], [PESSIMISTIC, 'lockAndSell'], [OPTIMISTIC, 'trySell']];

test('세 예제 함수: 1행이면 주문과 함께 커밋되고, 주문 저장이 실패하면 재고까지 되돌아온다', async () => {
  for (const [title, name] of EXAMPLES) {
    await prepare(10);
    assert.equal(await bookCode(title, name)[name](clientOf(on.a), 1), true);
    assert.deepEqual([await state(), await isClosed(on.a)], [[9, 1], true], title);
    await assert.rejects(bookCode(title, name, { saveOrder: failOrder })[name](clientOf(on.a), 1), /23502/);
    assert.deepEqual([await state(), await isClosed(on.a)], [[9, 1], true], title);
  }
});

test('조건부 UPDATE와 비관적 락 함수: 재고가 0이면 false이고 재고는 그대로, 주문은 0건이다', async () => {
  for (const [title, name] of EXAMPLES.slice(0, 2)) {
    await prepare(0);
    assert.equal(await bookCode(title, name)[name](clientOf(on.a), 1), false);
    assert.deepEqual([await state(), await isClosed(on.a)], [[0, 0], true], title);
  }
});

test('낙관적 락 함수: 읽은 뒤 버전이 바뀌면 false이고 주문은 0건, 다시 부르면 저장되고, 재고가 없으면 품절 예외다', async () => {
  await prepare(10);
  const readThenChanged = async (client, id) => {
    const seen = await readStock(client, id);
    await on.b.query('UPDATE stock SET quantity = quantity - 1, version = version + 1 WHERE product_id = 1');
    return seen;
  };
  assert.equal(await bookCode(OPTIMISTIC, 'trySell', { readStock: readThenChanged }).trySell(clientOf(on.a), 1), false);
  assert.deepEqual([await state(), await isClosed(on.a)], [[9, 0], true]);
  assert.equal(await bookCode(OPTIMISTIC, 'trySell').trySell(clientOf(on.a), 1), true);
  assert.deepEqual(await state(), [8, 1]);
  await prepare(0);
  await assert.rejects(bookCode(OPTIMISTIC, 'trySell').trySell(clientOf(on.a), 1), SoldOut);
  assert.deepEqual([await state(), await isClosed(on.a)], [[0, 0], true]);
});

test('비관적 락 함수: 둘째가 기다렸다가 앞이 커밋하면 8, 롤백하면 9를 남긴다', async () => {
  const { LOCK, WRITE, lockAndSell } = bookCode(PESSIMISTIC, 'LOCK, WRITE, lockAndSell');
  for (const [end, final] of [['COMMIT', 8], ['ROLLBACK', 9]]) {
    await prepare(10);
    await on.a.query('BEGIN');
    assert.deepEqual(await on.a.query(bind(LOCK, [1])), [['10']]);
    const second = lockAndSell(clientOf(on.b), 1);
    await waitBlocked(on.b, on.a);
    await on.a.query(bind(WRITE, [1, 9]));
    await on.a.query(end);
    assert.equal(await second, true);
    assert.deepEqual(await state(), [final, 1]);
  }
});

test('낙관적 락: 버전이 달라진 둘째는 0행이다', async () => {
  const update = `${bind(bookCode(OPTIMISTIC, 'SAVE').SAVE, [1, 9, 1])} RETURNING quantity, version`;
  assert.deepEqual(await on.a.query(update), [['9', '2']]);
  assert.deepEqual(await on.b.query(update), []);
});

test('REPEATABLE READ는 40001, 시간 제한과 NOWAIT는 55P03, SKIP LOCKED는 다음 행이다', async () => {
  await on.b.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await on.b.query('SELECT * FROM stock');
  await on.a.query('UPDATE stock SET quantity = 9 WHERE product_id = 1');
  assert.equal((await on.b.run('UPDATE stock SET quantity = 9 WHERE product_id = 1')).code, '40001');
  await on.b.query('ROLLBACK');
  await on.a.query('BEGIN');
  await on.a.query('SELECT * FROM stock WHERE product_id = 1 FOR UPDATE');
  assert.equal((await on.b.run('SELECT * FROM stock WHERE product_id = 1 FOR UPDATE NOWAIT')).code, '55P03');
  assert.deepEqual(await on.b.query('SELECT product_id FROM stock ORDER BY product_id LIMIT 1 FOR UPDATE SKIP LOCKED'), [['2']]);
  await on.b.query('BEGIN');
  await on.b.query("SET LOCAL lock_timeout = '2s'");
  assert.equal((await on.b.run('UPDATE stock SET quantity = 8 WHERE product_id = 1')).code, '55P03');
  await on.b.query('ROLLBACK');
  await on.a.query('ROLLBACK');
  assert.equal(await on.watch.value("SELECT boot_val FROM pg_settings WHERE name = 'lock_timeout'"), '0');
});

test('반대 순서로 잠그면 하나가 40P01이고, 다른 하나는 이어진다', async () => {
  const take = (id) => `UPDATE stock SET quantity = quantity - 1 WHERE product_id = ${id}`;
  await on.a.query('BEGIN');
  await on.b.query('BEGIN');
  await on.a.query(take(1));
  await on.b.query(take(2));
  const first = on.a.run(take(2));
  await waitBlocked(on.a, on.b);
  const codes = [await on.b.run(take(1)), await first].map((r) => r.code).sort();
  await on.a.query('ROLLBACK');
  await on.b.query('ROLLBACK');
  assert.deepEqual(codes, ['00000', '40P01']);
});

test('write skew: 서로 다른 지갑을 고치면 REPEATABLE READ도 통과시키고, SERIALIZABLE은 하나를 막는다', async () => {
  const both = async (level) => {
    await on.watch.query('CREATE TABLE IF NOT EXISTS wallet (id integer PRIMARY KEY, amount integer)');
    await on.watch.query('TRUNCATE wallet');
    await on.watch.query('INSERT INTO wallet VALUES (1, 50), (2, 50)');
    for (const db of [on.a, on.b]) {
      await db.query(`BEGIN ISOLATION LEVEL ${level}`);
      assert.deepEqual(await db.query('SELECT sum(amount) FROM wallet'), [['100']]);
    }
    const codes = [];
    for (const [db, id] of [[on.a, 1], [on.b, 2]]) codes.push((await db.run(`UPDATE wallet SET amount = amount - 80 WHERE id = ${id}`)).code);
    for (const db of [on.a, on.b]) codes.push((await db.run('COMMIT')).code);
    return [codes.filter((c) => c === '40001').length, Number(await on.watch.value('SELECT sum(amount) FROM wallet'))];
  };
  assert.deepEqual(await both('REPEATABLE READ'), [0, -60]);
  assert.deepEqual(await both('SERIALIZABLE'), [1, 20]);
});
