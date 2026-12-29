// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 결과를 다시 확인한다. IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { after, afterEach, before, test } from 'node:test';
import { connect, dataBytes, runFile, startServer, waitFor } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';

const image = process.env.IMAGE ?? 'postgres:19.0-trixie';
const CHAPTER = new URL('../../content/transactions/05-row-locks.json', import.meta.url);
const skip = !existsSync(CHAPTER);
const says = (sentence) => assert.ok(readFileSync(CHAPTER, 'utf8').includes(sentence), `원고에 없는 문장: ${sentence}`);
const blocks = () => JSON.parse(readFileSync(CHAPTER, 'utf8')).sections.flatMap((x) => x.blocks);
const source = (title) => blocks().find((x) => x.code?.title.startsWith(title)).code.source;
const parts = (text) => text.replace(/^--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean);
const tableOf = (answers) => blocks().flatMap((x) => [x.figure, x.card?.figure]).find((f) => f?.answers === answers).diagram;
const figureRows = (answers) => tableOf(answers).rows;
const columnsOf = (answers) => tableOf(answers).columns;
const cells = (row) => row.cells.map((c) => c.text ?? c);

const STRENGTHS = ['FOR UPDATE', 'FOR NO KEY UPDATE', 'FOR SHARE', 'FOR KEY SHARE'];
const SKU = "UPDATE product SET sku = sku || 'x' WHERE id = 7";
let server;
let on;
const overlap = (first, second, end) => s.overlap(on, first, second, end);

before(async () => {
  server = await startServer({ name: 'node-pg-tx-row-locks', image, lifetime: 240, settings: { max_prepared_transactions: 1 } });
  runFile(server, 'schema.sql');
  runFile(server, 'load.sql', { product_rows: 2000, order_rows: 1000, promotion_rows: 100 });
  const [a, b, c, d, watch] = await Promise.all(Array.from({ length: 5 }, () => connect(server)));
  on = { a, b, c, d, watch };
});
after(() => {
  if (!server) return;
  console.log('데이터 디렉터리(MB)', Math.round(dataBytes(server) / 1e6));
  server.stop();
});
afterEach(async () => {
  for (const session of [on.a, on.b, on.c, on.d]) await session.run('ROLLBACK');
});

test('외래 키가 없으면 FOR UPDATE도 항목 저장을 막지 않고, 더하면 막는다', async () => {
  const { waited } = await overlap(s.lock('FOR UPDATE'), s.item());
  assert.equal(waited, false);
  says(`같은 순서로 보내 보니 배치는 ${waited ? '기다렸습니다' : '기다리지 않았습니다'}`);
  assert.equal((await overlap(s.lock('FOR UPDATE'), s.item(999999))).code, '00000', '없는 상품도 저장된다');
  runFile(server, 'constraints.sql');
  for (const end of ['COMMIT', 'ROLLBACK']) {
    const r = await overlap(s.lock('FOR UPDATE'), s.item(), end);
    assert.deepEqual([r.waited, r.byFirst, r.event, r.code], [true, true, 'transactionid', '00000']);
  }
  assert.equal((await overlap(s.lock('FOR UPDATE'), s.item(999999))).code, '23503');
});

test('견줄 컬럼과 회원의 주문을 더한다', async () => {
  for (const sql of ['ALTER TABLE product ADD COLUMN sku text, ADD COLUMN slug text, ADD COLUMN promo text',
    "UPDATE product SET sku = 'S' || id, slug = 's' || id, promo = 'p' || id",
    'CREATE UNIQUE INDEX ON product (sku)', 'CREATE UNIQUE INDEX ON product (lower(slug))',
    'CREATE UNIQUE INDEX ON product (promo) WHERE price > 0',
    'DELETE FROM order_item WHERE product_id = 7', 'DELETE FROM promotion WHERE product_id = 7',
    `INSERT INTO orders SELECT i, 42, now(), now(), 1, 1000, 'pending', 'ORD-' || i FROM (VALUES (800001), (800002), (800003)) v (i)`,
    'ALTER TABLE orders ADD COLUMN is_subscription boolean NOT NULL DEFAULT false', 'UPDATE orders SET is_subscription = true WHERE id = 800003'])
    await on.watch.query(sql);
});

test('원고의 주문 SQL과 겹치면 배치의 INSERT가 기다리고, 세기만 바꾸면 지나간다', { skip }, async () => {
  const [begin, lock, count, commit] = parts(source('한정 상품의 주문'));
  const [insert] = parts(source('배치가 멈춘'));
  assert.deepEqual([begin, commit], ['BEGIN', 'COMMIT']);
  assert.equal((await overlap(`${lock}; ${count}`, insert)).waited, true);
  assert.equal((await overlap(lock.replace('FOR UPDATE', 'FOR NO KEY UPDATE'), insert)).waited, false);
  const [check] = parts(source('저장할 때 DB가'));
  assert.equal((await overlap(lock, check)).waited, true);
});

test('원고의 실험 표: 여섯 문장을 커밋하지 않은 채 세 문장을 보낸다', { skip }, async () => {
  const firsts = { ...Object.fromEntries(STRENGTHS.map((x) => [x, s.lock(x)])), '가격 UPDATE': s.PRICE, '상품 코드 UPDATE': SKU };
  const written = blocks().find((x) => x.experiment).experiment.output.split('\n').slice(1).map((l) => l.split('\t'));
  assert.deepEqual(written.map(([x]) => x), Object.keys(firsts));
  for (const end of ['COMMIT', 'ROLLBACK'])
    for (const [name, ...expected] of written) {
      const actual = [];
      for (const second of [s.item(), s.PRICE, s.READ]) {
        const r = await overlap(firsts[name], second, end);
        assert.equal(r.code, '00000');
        actual.push(s.label(r));
      }
      assert.deepEqual(actual, expected, `${name} ${end}`);
    }
});

test('원고의 충돌표: 네 세기를 서로 견준다', { skip }, async () => {
  const rows = figureRows('누가 쥔 락이 누구를 막을까?');
  assert.deepEqual(rows.map((r) => r.label), STRENGTHS);
  for (const row of rows) {
    const actual = [];
    for (const want of columnsOf('누가 쥔 락이 누구를 막을까?')) actual.push(s.label(await overlap(s.lock(row.label), s.lock(want.replace(' 원함', '')))));
    assert.deepEqual(actual, cells(row));
    assert.equal((await overlap(s.lock(row.label), s.lock('FOR UPDATE'))).waited, true);
  }
});

test('원고의 표: 상품을 확인하는 문장만 기다린다', { skip }, async () => {
  await on.watch.query(s.item(8));
  await on.watch.query(s.item(7));
  const statements = {
    '7번 항목 INSERT': s.item(7), '상품을 7번으로 변경': 'UPDATE order_item SET product_id = 7 WHERE id = (SELECT max(id) FROM order_item WHERE product_id = 8)',
    '수량만 UPDATE': 'UPDATE order_item SET quantity = quantity + 1 WHERE product_id = 7', '항목 DELETE': 'DELETE FROM order_item WHERE product_id = 7', '8번 항목 INSERT': s.item(8),
  };
  const rows = figureRows('어떤 문장이 상품 행에서 기다릴까?');
  assert.deepEqual(rows.map((r) => r.label), Object.keys(statements));
  for (const row of rows) assert.equal(s.label(await overlap(s.lock('FOR UPDATE'), statements[row.label])), cells(row)[1], row.label);
});

test('원고의 표: 외래 키가 가리킬 수 있는 유니크 인덱스의 컬럼만 키로 친다', { skip }, async () => {
  const statements = {
    '유니크 인덱스': SKU, '위와 같고 값도 같음': 'UPDATE product SET sku = sku WHERE id = 7', '부분 유니크 인덱스': "UPDATE product SET promo = promo || 'x' WHERE id = 7",
    '식에 건 유니크': "UPDATE product SET slug = slug || 'x' WHERE id = 7", '인덱스 없음': s.PRICE,
  };
  const rows = figureRows('어떤 컬럼을 고치면 항목 저장이 멈출까?');
  assert.deepEqual(rows.map((r) => r.label), Object.keys(statements));
  for (const row of rows) assert.equal(s.label(await overlap(statements[row.label], s.item())), cells(row)[1], row.label);
});

test('원고의 표: 조인하면 상품까지 잠기고, OF로 고르면 고른 테이블만 잠긴다', { skip }, async () => {
  await on.watch.query(s.item(7));
  const inner = 'SELECT i.id FROM order_item i JOIN product p ON p.id = i.product_id WHERE i.product_id = 7';
  const left = 'SELECT p.id FROM product p LEFT JOIN promotion m ON m.product_id = p.id WHERE p.id = 7';
  const rows = figureRows('조인에서 잠글 테이블을 고르면 무엇이 달라질까?').map(cells);
  assert.equal(s.label(await overlap(`${inner} FOR UPDATE`, s.item())), rows[0][1]);
  assert.equal(s.label(await overlap(`${inner} FOR UPDATE OF i`, s.item())), rows[1][1]);
  assert.equal((await on.a.run(`${left} FOR UPDATE`)).code, rows[2][0]);
  assert.equal(s.label(await overlap(`${left} FOR UPDATE OF p`, s.item())), rows[3][1]);
});

test('배치가 먼저 저장하면 FOR UPDATE가 배치의 커밋까지 기다리고, FOR NO KEY UPDATE는 지나간다', async () => {
  assert.equal((await overlap(s.item(), s.lock('FOR UPDATE'))).waited, true);
  assert.equal((await overlap(`${s.item()}; ${s.item(8)}`, s.lock('FOR UPDATE'))).waited, true, '다른 상품까지 저장하는 동안에도');
  assert.equal((await overlap(s.item(), s.lock('FOR NO KEY UPDATE'))).waited, false);
});

test('한도: FOR NO KEY UPDATE면 뒤의 주문이 2개를 세고, FOR SHARE면 4개가 팔린다', async () => {
  const clear = () => on.watch.query('DELETE FROM order_item WHERE order_id IN (800001, 800002)');
  for (const strength of ['FOR UPDATE', 'FOR NO KEY UPDATE']) {
    assert.deepEqual(await s.limitedOrders(on, strength), { waited: true, seen: [0, 2], total: 2 });
    await clear();
  }
  for (const strength of ['FOR SHARE', 'FOR KEY SHARE']) {
    const { total, ...rest } = await s.limitedOrders(on, strength);
    assert.deepEqual(rest, { waited: false, seen: [0, 0] });
    says(`둘이 함께 잠그고 함께 0개를 셉니다. ${total}개가 팔립니다`);
    await clear();
  }
  for (const strength of ['FOR UPDATE', 'FOR NO KEY UPDATE']) {
    const { total, ...rest } = await s.limitedOrders(on, strength, 'REPEATABLE READ');
    assert.deepEqual(rest, { waited: true, seen: [0, 0] }, '락을 얻고도 기다리기 전의 시점으로 센다');
    says(`\`FOR UPDATE\`로 잠가도 **${total}개가 팔렸습니다**`);
    await clear();
  }
});

// 원고의 buy를 그대로 돌린다. m.findOneOrFail은 고른 모드의 잠그는 문장을, 나머지 둘은 원고의 SQL과 저장을 보낸다.
const MODES = { for_no_key_update: 'FOR NO KEY UPDATE' };
const buyWith = (session, id, afterLock = async () => {}) => {
  const [, , count] = parts(source('한정 상품의 주문'));
  const m = { findOneOrFail: async (_, { where, lock: { mode } }) => { await session.query(s.lock(MODES[mode], where.id)); await afterLock(); } };
  const db = { transaction: async (work) => {
    await session.query('BEGIN');
    try {
      await work(m);
      await session.query('COMMIT');
    } catch (e) {
      await session.query('ROLLBACK');
      throw e;
    }
  } };
  const saveOrder = (_, { productId, quantity }) => session.query(s.item(productId, id, quantity));
  const buy = new Function('Product', 'countBought', 'saveOrder', `${source('잠그는 세기')}\nreturn buy;`)({}, async () => Number(await session.value(count)), saveOrder);
  return buy(db, { productId: 7, quantity: 2 });
};

test('원고의 buy: 배치와 겹쳐도 배치는 지나가고, 겹친 주문은 하나만 저장돼 한도가 지켜진다', { skip }, async () => {
  const { a, b, c, watch } = on;
  let second;
  const first = buyWith(a, 800001, async () => {
    second = buyWith(b, 800002).then(() => '저장됨', (e) => e.message);
    await s.waiting(watch, b);
    await c.query('BEGIN');
    assert.equal((await c.run(s.item(7, 800003, 2))).code, '00000', '배치는 기다리지 않는다');
    await c.query('COMMIT');
  });
  await first;
  assert.equal(await second, '구매 한도 초과');
  assert.equal(await watch.value(s.BOUGHT), '2');
  assert.equal(await watch.value(s.BOUGHT.replace('AND NOT o.is_subscription', '')), '4', '정기 배송 주문까지 세면 넘은 것처럼 보인다');
  await assert.rejects(buyWith(a, 800002), /구매 한도 초과/);
  await watch.query('DELETE FROM order_item WHERE order_id IN (800001, 800002, 800003)');
});

test('저장점으로 되돌아가면 그 뒤에 얻은 행 락이 풀린다', async () => {
  for (const one of ['BEGIN', 'SAVEPOINT before_lock', s.lock('FOR UPDATE')]) await on.a.query(one);
  const probe = s.lock('FOR KEY SHARE NOWAIT');
  const refused = await on.b.run(probe);
  assert.equal(refused.code, '55P03');
  assert.match(refused.message, new RegExp(told('could not')));
  await on.a.query('ROLLBACK TO SAVEPOINT before_lock');
  assert.equal((await on.b.run(probe)).code, '00000');
});

// 진단 4번이 견주는 오류 메시지를 원고에서 읽는다.
const told = (part) => {
  const [found] = blocks().find((x) => x.steps).steps[3].judge.matchAll(/`([^`]+)`/g).map(([, text]) => text).filter((text) => text.startsWith(part));
  assert.ok(found, part);
  return found;
};

test('NOWAIT은 함께 쥘 수 있는 락이면 지나간다', { skip }, async () => {
  const [nowait] = parts(source('기다리는 한도를'));
  for (const [strength, code] of [['FOR KEY SHARE', '00000'], ['FOR SHARE', '55P03']]) {
    await on.a.query('BEGIN');
    await on.a.query(s.lock(strength));
    assert.equal((await on.b.run(nowait)).code, code, strength);
    await on.a.query('ROLLBACK');
  }
});

test('준비된 트랜잭션이 막으면 진단 쿼리의 blocker가 0이다', { skip }, async () => {
  const [find] = parts(source('기다리는 연결과'));
  for (const one of ['BEGIN', s.lock('FOR UPDATE'), "PREPARE TRANSACTION 'left_behind'"]) await on.a.query(one);
  const saved = on.b.query(s.item());
  await s.waiting(on.watch, on.b);
  const rows = await on.watch.query(find);
  assert.deepEqual(rows.map((r) => [r[0], r[3], r[4]]), [[on.b.pid, '0', '']]);
  assert.equal(await on.watch.value('SELECT gid FROM pg_prepared_xacts'), 'left_behind');
  await on.watch.query("ROLLBACK PREPARED 'left_behind'");
  await saved;
});

test('지우기 전 확인: FOR NO KEY UPDATE는 새 항목이 끼어들어 23503, FOR UPDATE는 막는다', async () => {
  await on.watch.query("INSERT INTO product (id, created_at, seller_id, brand_id, category_id, price, name) VALUES (5000, now(), 1, 1, 1, 1000, '지울 상품')");
  const remove = `${s.lock('FOR UPDATE', 5000)}; DELETE FROM product WHERE id = 5000`;
  assert.equal((await overlap(remove, s.item(5000), 'ROLLBACK')).waited, true);
  await on.a.query('BEGIN');
  await on.a.query(s.lock('FOR NO KEY UPDATE', 5000));
  assert.equal((await on.b.run(s.item(5000))).code, '00000');
  assert.equal((await on.a.run('DELETE FROM product WHERE id = 5000')).code, '23503');
  for (const session of [on.a, on.b]) await session.run('ROLLBACK');
  await on.watch.query('DELETE FROM order_item WHERE product_id = 5000');
  const late = await overlap(remove, s.item(5000));
  assert.equal(late.waited, true);
  says(`상품이 지워지면 기다리던 저장은 \`${late.code}\`으로 끝납니다`);
});

test('행 락은 pg_locks에 행으로 보이지 않고, 잠그는 SELECT도 WAL을 남기며 읽기 전용에서는 25006이다', async () => {
  await on.a.query('BEGIN');
  await on.a.query(s.lock('FOR UPDATE'));
  const seats = () => on.watch.query("SELECT DISTINCT format('(%s,%s)', page, tuple) FROM pg_locks WHERE locktype = 'tuple' AND relation = 'product'::regclass");
  assert.deepEqual(await seats(), []);
  const seat = await on.watch.query('SELECT ctid FROM product WHERE id = 7');
  for (const wanted of [s.lock('FOR UPDATE'), s.item()]) {
    const sent = on.b.run(wanted);
    await s.waiting(on.watch, on.b);
    assert.deepEqual(await seats(), seat, '기다리는 연결이 생기면 행의 자리가 보인다');
    await on.watch.query(`SELECT pg_cancel_backend(${on.b.pid})`);
    await sent;
  }
  await on.a.query('COMMIT');
  const wal = async (sql) => {
    const from = await on.watch.value('SELECT pg_current_wal_insert_lsn()');
    await on.a.query(sql);
    return Number(await on.watch.value(`SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), '${from}')`));
  };
  await wal(s.READ);
  assert.ok(await wal(s.lock('FOR UPDATE')) > 0);
  await on.a.query('BEGIN READ ONLY');
  assert.equal((await on.a.run(s.lock('FOR UPDATE'))).code, '25006');
});

test('줄: 셋째 주문은 둘째를 tuple로 기다리고, 항목 저장끼리는 모두 첫째를 가리킨다', async () => {
  const { a, b, c, d } = on;
  const { seen, passed } = await s.queue(on, [a, b, c, d], s.lock('FOR UPDATE'));
  assert.deepEqual(seen.map((x) => x.event), ['transactionid', 'tuple', 'tuple']);
  says(`이때 주문 3의 \`wait_event\`는 \`${seen[1].event}\`입니다`);
  assert.deepEqual(seen.map((x) => x.blockers), [[a.pid], [b.pid], [b.pid, c.pid]]);
  assert.deepEqual(passed, [b.pid, c.pid, d.pid]);
  for (let i = 0; i < 9; i += 1) assert.deepEqual((await s.queue(on, [a, b, c, d], s.lock('FOR UPDATE'))).passed, [b.pid, c.pid, d.pid]);
  await a.query('BEGIN');
  await a.query(s.lock('FOR UPDATE'));
  const saves = [];
  for (const session of [b, c]) {
    saves.push(session.query(s.item()));
    assert.deepEqual(await s.waiting(on.watch, session), { event: 'transactionid', blockers: [a.pid] });
  }
  await a.query('COMMIT');
  await Promise.all(saves);
});

test('순서: 앞사람이 행을 고치면 온 순서가 뒤바뀌는 때가 있다', async () => {
  const { a, b, c, d } = on;
  const order = [b.pid, c.pid, d.pid].join();
  const swapped = async () => (await s.queue(on, [a, b, c, d], s.PRICE)).passed.join() !== order;
  let found = false;
  for (let i = 0; i < 60 && !found; i += 1) found = await swapped();
  assert.ok(found);
});

test('원고의 진단 쿼리: 기다릴 때만 행이 나오고, 쉬는 트랜잭션을 가리킨다', { skip }, async () => {
  const [find] = parts(source('기다리는 연결과'));
  await on.a.query('BEGIN');
  await on.a.query(s.lock('FOR UPDATE'));
  assert.deepEqual(await on.watch.query(find), []);
  const saved = on.b.query(s.item());
  await s.waiting(on.watch, on.b);
  const [[pid, event, , blocker, state]] = await on.watch.query(find);
  assert.deepEqual([pid, event, blocker, state], [on.b.pid, 'transactionid', on.a.pid, 'idle in transaction']);
  await on.a.query('COMMIT');
  await saved;
});

test('원고의 진단: 외래 키 셋을 찾고, KEY SHARE NOWAIT으로 락의 세기를 가른다', { skip }, async () => {
  const keys = await on.watch.query(parts(source('product를 가리키는'))[0]);
  assert.deepEqual(keys.map(([table]) => table).sort(), ['order_item', 'promotion', 'stock']);
  const steps = blocks().find((x) => x.steps).steps;
  const probe = steps[3].look.match(/`(SELECT .*?);`/)[1];
  assert.equal((await on.b.run(probe)).rows.length, 1);
  for (const [first, code] of [[s.lock('FOR UPDATE'), '55P03'], [SKU, '55P03'], [s.lock('FOR NO KEY UPDATE'), '00000'], [s.PRICE, '00000']]) {
    await on.a.query('BEGIN');
    await on.a.query(first);
    assert.equal((await on.b.run(probe)).code, code, first);
    await on.a.query('ROLLBACK');
  }
});

test('원고의 한도 둘: 행 락은 NOWAIT과 lock_timeout 모두 55P03, 그 뒤 문장은 25P02', { skip }, async () => {
  const [nowait, begin, limit] = parts(source('기다리는 한도를'));
  assert.equal(begin, 'BEGIN');
  await on.b.query(limit);
  await on.watch.query('SELECT 1');
  assert.equal(await on.b.value('SHOW lock_timeout'), '0');
  await on.a.query('BEGIN');
  await on.a.query(s.lock('FOR UPDATE'));
  assert.equal((await on.b.run(nowait)).code, '55P03');
  await on.b.query('BEGIN');
  await on.b.query(limit);
  const failed = await on.b.run(s.item());
  assert.deepEqual([failed.code, (await on.b.run('SELECT 1')).code], ['55P03', '25P02']);
  assert.match(failed.notices, /relation "product"/);
  await on.b.query('ROLLBACK');
  assert.equal(await on.b.value('SHOW lock_timeout'), '0');
});

test('테이블이 막히면 NOWAIT도 기다리고, lock_timeout은 끊는다', { skip }, async () => {
  const [nowait, , limit] = parts(source('기다리는 한도를'));
  await on.a.query('BEGIN');
  await on.a.query('LOCK TABLE product IN ACCESS EXCLUSIVE MODE');
  const sent = on.b.run(nowait);
  assert.equal((await s.waiting(on.watch, on.b)).event, 'relation');
  await on.watch.query(`SELECT pg_cancel_backend(${on.b.pid})`);
  assert.equal((await sent).code, '57014');
  await on.b.query('BEGIN');
  await on.b.query(limit);
  const late = await on.b.run(nowait);
  assert.equal(late.code, '55P03');
  assert.match(late.message, new RegExp(told('lock timeout')));
  assert.doesNotMatch(late.message, new RegExp(told('could not')));
});

test('lock_timeout은 락마다 새로 잰다: 한 문장이 두 번 기다리면 합이 한도를 넘어도 성공한다', async () => {
  const { a, b, c, watch } = on;
  const pause = () => new Promise((resolve) => setTimeout(resolve, 1400));
  for (const [session, id] of [[a, 11], [c, 12]]) {
    await session.query('BEGIN');
    await session.query(s.lock('FOR UPDATE', id));
  }
  await b.query('BEGIN');
  await b.query("SET LOCAL lock_timeout = '2s'");
  const from = Date.now();
  const both = b.run(`${s.item(11)}, (920000, 1, 12, 1, 1000)`);
  await s.waiting(watch, b);
  await pause();
  await a.query('COMMIT');
  await waitFor(async () => (await s.waiting(watch, b)).blockers.join() === c.pid, '둘째 상품을 기다림');
  await pause();
  await c.query('COMMIT');
  assert.equal((await both).code, '00000');
  assert.ok(Date.now() - from > 2000);
});

test('고르기의 상품 편집: FOR SHARE로 함께 잠근 둘은 서로의 UPDATE를 막는다', async () => {
  const { a, b, watch } = on;
  for (const session of [a, b]) {
    await session.query('BEGIN');
    await session.query(s.lock('FOR SHARE'));
  }
  const first = a.run(s.PRICE);
  assert.deepEqual((await s.waiting(watch, a)).blockers, [b.pid]);
  const second = b.run(s.PRICE);
  const codes = [(await Promise.race([first, second])).code];
  for (const session of [a, b]) await session.run('ROLLBACK');
  codes.push(...(await Promise.all([first, second])).map((r) => r.code));
  assert.ok(codes.includes('40P01'));
});
