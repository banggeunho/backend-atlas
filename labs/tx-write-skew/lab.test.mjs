// 사용: node --test lab.test.mjs : 컨테이너를 띄워 원고의 결과를 다시 확인한다. TX_IMAGE로 다른 버전을 고른다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { connect, dataBytes, startServer } from '../pg-common/pg.mjs';
import * as s from './scenarios.mjs';

const CHAPTER = new URL('../../content/transactions/03-write-skew.json', import.meta.url);
const chapter = JSON.parse(readFileSync(CHAPTER, 'utf8'));
const blocks = chapter.sections.flatMap((x) => x.blocks);
const source = (title) => {
  const found = blocks.filter((x) => x.code?.title.startsWith(title));
  assert.equal(found.length, 1, `한 곳이어야 함: ${title}`);
  return found[0].code.source;
};
const parts = (text) => text.split(';').map((x) => x.replace(/--.*$/gm, '').trim()).filter(Boolean);
const outputs = blocks.filter((x) => x.experiment).map((x) => x.experiment.output.split('\n').slice(1).map((l) => l.split('\t')));

const [, COUNT, ORDER, ITEM] = parts(source('세고 나서'));
const [TABLE] = parts(source('회원과 상품마다'));
const [UPSERT] = parts(source('없으면 넣고'));
const [LIMITED] = parts(source('상품마다 한도가'));
const CHECK = /CONSTRAINT purchase_limit\s+CHECK \([^)]*\)/;
const NO_CHECK = TABLE.replace(CHECK, '');
const [NOT_NEGATIVE] = JSON.stringify(blocks).match(/quantity >= 0(?=`만 남기고)/);
const ANY_LIMIT = TABLE.replace(CHECK, `CHECK (${NOT_NEGATIVE})`);
const book = { table: TABLE, sql: UPSERT };
const insertOrder = (id) => [ORDER, ITEM].join(';').replaceAll('90001', id);
let server;
let on;

before(async () => {
  server = await startServer({ name: 'node-pg-tx-write-skew', image: process.env.TX_IMAGE, lifetime: 120 });
  const [a, b, watch] = await Promise.all([connect(server), connect(server), connect(server)]);
  on = { a, b, watch };
  await s.prepare(server, watch);
  console.log('서버', await watch.value('SHOW server_version'));
});
after(() => {
  if (!server) return;
  console.log(`디스크 ${Math.round(dataBytes(server) / 1024 ** 2)}MiB`);
  server.stop();
});

test('원고의 첫째 표: 세고 저장하면 4개가 팔리고, 재고 행이 겹칠 때만 REPEATABLE READ가 막는다', async () => {
  const rows = [];
  for (const stock of [false, true])
    for (const level of [s.RC, s.RR]) {
      const r = await s.countThenInsert(on, { level, stock, count: COUNT, insert: insertOrder });
      assert.deepEqual(r.seen, [0, 0]);
      rows.push([`${level}, ${stock ? '재고까지' : '주문만'}`, r.code === '00000' ? '커밋됨' : `오류 ${r.code}`, `${r.sold}개`]);
    }
  assert.deepEqual(outputs[0], rows);
  const { reading } = blocks.find((x) => x.experiment).experiment;
  assert.ok(reading.includes(`두 수준 모두 ${rows[0][2]}가 팔립니다`) && rows[1][2] === rows[0][2]);
});

test('첫째가 롤백하면 어느 쪽이든 둘째만 팔린다', async () => {
  for (const stock of [false, true])
    for (const level of [s.RC, s.RR]) {
      const r = await s.countThenInsert(on, { level, stock, end: 'ROLLBACK' });
      assert.deepEqual([r.code, r.sold], ['00000', 2]);
    }
});

test('하나씩 실행하면 둘째는 2개를 본다', async () => {
  assert.deepEqual(await s.oneByOne(on), { seen: [0, 2], sold: 2 });
});

const lines = (result) => (typeof result === 'number' ? `${result}줄` : result);
const left = (totals) => (totals.length ? totals.join() : '행 없음');
const alone = (options) => async () => {
  const r = await s.buyAlone(on, { ...book, ...options });
  return [lines(r.second), left(r.totals)];
};
const together = (options) => async () => {
  const r = await s.buyTogether(on, { ...book, ...options });
  assert.equal(r.first, 1);
  const both = r.second === 1 && options.end !== 'ROLLBACK';
  return [`${both ? '둘 다' : '둘째'} ${lines(r.second)}`, left(r.totals)];
};
const TEN = [
  alone({ quantity: 2 }), alone({ quantity: 3 }),
  together({ first: 2, second: 2 }), together({ first: 2, second: 2, end: 'ROLLBACK' }), together({ first: 1, second: 1 }),
  alone({ quantity: 1, start: 2 }), alone({ quantity: 3, start: 0 }), alone({ quantity: -1, start: 2 }),
  alone({ quantity: 0, start: 2 }), together({ first: 1, second: 1, level: s.RR }),
];

test('원고의 둘째 표 열 줄은 원고의 테이블과 문장으로 돌린 결과와 같다', async () => {
  assert.equal(outputs[1].length, TEN.length);
  for (const [i, run] of TEN.entries()) assert.deepEqual(await run(), outputs[1][i].slice(1), outputs[1][i][0]);
});

test('CHECK를 빼면 첫 구매 3개가 저장된다', async () => {
  assert.notEqual(NO_CHECK, TABLE);
  assert.deepEqual(await s.buyAlone(on, { ...book, table: NO_CHECK, quantity: 3 }), { second: 1, totals: [3] });
});

test('REPEATABLE READ와 SERIALIZABLE의 둘째는 합계 행이 이미 있어도 40001이고, 첫째가 롤백하면 성공한다', async () => {
  for (const level of [s.RR, s.SER])
    for (const start of [undefined, 0]) {
      const run = (end) => s.buyTogether(on, { ...book, first: 1, second: 1, level, start, end });
      assert.deepEqual(await run('COMMIT'), { first: 1, second: '40001', totals: [1] });
      assert.deepEqual(await run('ROLLBACK'), { first: 1, second: 1, totals: [1] });
    }
});

test('고쳐 보고 0줄이면 넣기: 기본 키가 있으면 23505, 없으면 행이 둘이다', async () => {
  assert.deepEqual(await s.updateThenInsert(on, { key: true }), { changed: [0, 0], code: '23505', totals: [2] });
  assert.deepEqual(await s.updateThenInsert(on, { key: false }), { changed: [0, 0], code: '00000', totals: [2, 2] });
});

test('0줄로 끝나도 합계 행의 락은 롤백할 때까지 남는다', async () => {
  assert.deepEqual(await s.zeroRowsKeepsLock(on), { zero: 0, during: '55P03', after: '00000' });
});

test('장바구니: 다른 상품 두 줄은 한 문장으로 들어가고, 같은 상품 두 줄은 21000이다', async () => {
  const cart = (values) => on.a.run(UPSERT.replace('($1, $2, $3)', values));
  await s.resetTotal(on.watch, { table: TABLE });
  assert.equal((await cart('(42, 7, 1), (42, 8, 2)')).rows.length, 2);
  const twice = async (start) => {
    await s.resetTotal(on.watch, { table: TABLE, start });
    const { code, rows } = await cart('(42, 7, 1), (42, 7, 1)');
    return [code, rows.length, await s.totals(on.watch)];
  };
  assert.deepEqual(await twice(), ['21000', 0, []]);
  assert.deepEqual(await twice(1), ['21000', 0, [1]]);
  assert.deepEqual(await twice(2), ['00000', 0, [2]]);
  const { figure } = blocks.find((x) => x.card?.term.startsWith('장바구니')).card;
  assert.deepEqual(figure.diagram.rows.map(({ cells }) => cells[0].text), ['2줄', '21000', '0줄']);
});

test('다른 회원은 같은 상품을 사도 기다리지 않는다', async () => {
  await s.resetTotal(on.watch, { table: TABLE });
  await on.a.query('BEGIN');
  await s.buy(on.a, 2, UPSERT);
  await on.b.query("SET lock_timeout = '1s'");
  assert.equal((await on.b.run(s.fill(UPSERT, [43, s.PRODUCT, 2]))).code, '00000');
  await on.b.query('RESET lock_timeout');
  await on.a.query('ROLLBACK');
});

// 매개변수의 형을 DB가 정하게 해, 앱이 보내는 것과 같은 모양으로 실행한다.
const prepared = async (sql, values) => {
  await on.a.query(`PREPARE book AS ${sql}`);
  const result = await on.a.run(`EXECUTE book (${values})`);
  await on.a.query('DEALLOCATE book');
  return result.code === '00000' ? result.rows.length : result.code;
};

test('원고의 두 문장은 매개변수로 보내도 같다', async () => {
  await s.resetTotal(on.watch, { table: TABLE });
  assert.equal(await prepared(UPSERT, [42, 7, 2]), 1);
  assert.equal(await prepared(UPSERT, [42, 7, 1]), 0);
});

test('상품마다 다른 한도: 넘으면 언제나 0줄이고, 0과 음수도 막는다', async () => {
  for (const [start, quantity, rows, total] of [[undefined, 6, 0, []], [undefined, 5, 1, [5]], [3, 3, 0, [3]], [3, 2, 1, [5]], [3, 0, 0, [3]], [3, -2, 0, [3]], [undefined, 0, 0, []], [undefined, -2, 0, []]]) {
    await s.resetTotal(on.watch, { table: ANY_LIMIT, start });
    assert.equal(await prepared(LIMITED, [42, 7, quantity, 5]), rows, `${start} + ${quantity}`);
    assert.deepEqual(await s.totals(on.watch), total);
  }
  const sql = LIMITED.replaceAll('$4', '5');
  assert.deepEqual(await s.buyTogether(on, { table: ANY_LIMIT, sql, first: 3, second: 3 }), { first: 1, second: 0, totals: [3] });
});

const LOST_UPDATE = JSON.parse(readFileSync(new URL('../../content/transactions/02-lost-update.json', import.meta.url), 'utf8'));
const COMMIT_IF = LOST_UPDATE.sections.flatMap((x) => x.blocks).find((x) => x.code?.title.startsWith('성공하면 커밋하고')).code.source;
const lockAndCount = (saveOrder) => runInNewContext(`${COMMIT_IF}\n${source('상품 행을 잠그고')}\n({ LOCK_PRODUCT, COUNT_BOUGHT, buy })`, { saveOrder });
const { LOCK_PRODUCT, COUNT_BOUGHT } = lockAndCount();
const LOCK = s.fill(LOCK_PRODUCT, [s.PRODUCT]);
const LOCKED_COUNT = s.fill(COUNT_BOUGHT, [s.CUSTOMER, s.PRODUCT]);

test('상품 행을 잠그고 세는 함수: 겹친 둘째는 기다렸다가 한도에 걸리면 주문이 남지 않고, 1개씩이면 둘 다 저장된다', async () => {
  const together = async (quantity, saveOrder = (id) => s.insertOrder(id, quantity)) => {
    await s.resetOrders(on.watch);
    const buyOn = (link, id) => lockAndCount((client) => client.query(saveOrder(id))).buy(asClient(link), { customer: s.CUSTOMER, product: s.PRODUCT, quantity });
    await on.a.query('BEGIN');
    await on.a.query(LOCK);
    await on.a.query(s.insertOrder(s.FIRST_ORDER, quantity));
    const second = buyOn(on.b, s.FIRST_ORDER + 1);
    await s.waitBlocked(on.watch, on.b.pid, on.a.pid);
    await on.a.query('COMMIT');
    return [await second, Number(await on.watch.value(s.COUNT))];
  };
  assert.deepEqual(await together(2), [false, 2]);
  assert.deepEqual(await together(1), [true, 2]);
  await assert.rejects(together(1, () => 'INSERT INTO orders (id) VALUES (NULL)'), { code: '23502' });
  assert.equal(Number(await on.watch.value(s.COUNT)), 1);
});

test('상품 행을 잠그고 세기: READ COMMITTED는 2개, REPEATABLE READ는 0개를 센다', async () => {
  const run = (level, end) => s.lockThenCount(on, { level, end, lock: LOCK, count: LOCKED_COUNT });
  const { states } = blocks.find((x) => x.figure?.answers.startsWith('상품 행을 기다린')).figure.diagram;
  const told = (id) => states.find((x) => x.id === id).note;
  const [rc, rr] = [await run(s.RC, 'COMMIT'), await run(s.RR, 'COMMIT')];
  assert.match(told('rc'), new RegExp(`${rc.seen}개를 보고 한도 초과`));
  assert.match(told('rr'), new RegExp(`${rr.seen}개를 세어 ${rr.sold}개가 팔리고`));
  assert.deepEqual(await run(s.RC, 'COMMIT'), { code: '00000', seen: 2, sold: 2 });
  assert.deepEqual(await run(s.RR, 'COMMIT'), { code: '00000', seen: 0, sold: 4 });
  for (const level of [s.RC, s.RR]) assert.deepEqual(await run(level, 'ROLLBACK'), { code: '00000', seen: 0, sold: 2 });
});

test('상품 행을 잠그지 않는 경로가 하나 있으면 다시 4개가 팔린다', async () => {
  assert.deepEqual(await s.skipLock(on), { seen: 0, sold: 4 });
});

const [CANCEL] = parts(source('취소하면서'));
const cancel = async (link = on.a, sql = CANCEL) => (await link.query(`${sql} RETURNING t.quantity`)).length;
const paidOnce = async (start) => {
  await s.resetOrders(on.watch);
  await s.resetTotal(on.watch, { table: TABLE, start });
  await on.watch.query(insertOrder(s.FIRST_ORDER));
};

test('원고의 취소는 한 문장이고, 다시 산 뒤에 옛 취소가 또 와도 새 구매의 합계를 줄이지 않는다', async () => {
  assert.equal(parts(source('취소하면서')).length, 1);
  await paidOnce(2);
  assert.deepEqual([await cancel(), await s.totals(on.watch)], [1, [0]]);
  assert.equal((await s.buy(on.a, 2, UPSERT)).rows.length, 1);
  await on.a.query(insertOrder(s.FIRST_ORDER + 1));
  assert.deepEqual([await cancel(), await s.totals(on.watch)], [0, [2]]);
});

test('합계 행이 없으면 취소는 0줄이고, 롤백해야 주문이 취소되지 않은 채로 남는다', async () => {
  assert.match(JSON.stringify(blocks), /합계가 0줄이면 \*\*트랜잭션을 롤백합니다/);
  const status = () => on.watch.value(`SELECT status FROM orders WHERE id = ${s.FIRST_ORDER}`);
  const ended = [];
  for (const end of ['COMMIT', 'ROLLBACK']) {
    await paidOnce(2);
    await on.watch.query('DELETE FROM purchase_total');
    await on.a.query('BEGIN');
    assert.equal(await cancel(on.a), 0);
    await on.a.query(end);
    ended.push(await status());
  }
  assert.deepEqual(ended, ['cancelled', 'paid']);
});

test('겹친 두 취소는 합계를 한 번만 줄이고, 앞의 구매를 기다린 취소는 최신 합계에서 뺀다', async () => {
  await paidOnce(2);
  await on.a.query('BEGIN');
  assert.equal(await cancel(on.a), 1);
  const second = cancel(on.b);
  await s.waitBlocked(on.watch, on.b.pid, on.a.pid);
  await on.a.query('COMMIT');
  assert.deepEqual([await second, await s.totals(on.watch)], [0, [0]]);
  // 1개를 산 회원이 1개를 더 사는 동안 앞의 주문을 취소한다. 빼는 수만 그 주문의 수량으로 바꾼다.
  const cancelOne = CANCEL.replace('t.quantity - 2', 't.quantity - 1');
  assert.notEqual(cancelOne, CANCEL);
  await s.resetOrders(on.watch);
  await s.resetTotal(on.watch, { table: TABLE, start: 1 });
  await on.watch.query(s.insertOrder(s.FIRST_ORDER, 1));
  await on.a.query('BEGIN');
  assert.equal((await s.buy(on.a, 1, UPSERT)).code, '00000');
  const late = cancel(on.b, cancelOne);
  await s.waitBlocked(on.watch, on.b.pid, on.a.pid);
  await on.a.query('COMMIT');
  assert.deepEqual([await late, await s.totals(on.watch)], [1, [1]]);
});

test('부분 유니크 인덱스는 유효한 구매 둘을 막고, 취소한 뒤의 구매는 받는다', async () => {
  const { figure } = blocks.find((x) => x.card?.term.startsWith('취소한 뒤 다시')).card;
  await on.watch.query(`CREATE TABLE purchase (customer_id bigint NOT NULL, product_id bigint NOT NULL, quantity integer NOT NULL CHECK (quantity = 1), status text NOT NULL)`);
  await on.watch.query(`CREATE UNIQUE INDEX ON purchase (customer_id, product_id) WHERE status <> 'cancelled'`);
  const purchase = async (quantity) => (await on.a.run(`INSERT INTO purchase VALUES (42, 7, ${quantity}, 'paid')`)).code;
  const results = [await purchase(1), await purchase(1)];
  await on.a.query("UPDATE purchase SET status = 'cancelled'");
  results.push(await purchase(1));
  await on.a.query('DELETE FROM purchase');
  results.push(await purchase(2));
  const told = figure.diagram.rows.map(({ cells }) => cells[1].text);
  assert.deepEqual(told, results.map((code) => (code === '00000' ? '저장됨' : code)));
  for (const row of ["NULL, 7, 1, 'paid'", "42, NULL, 1, 'paid'", "42, 7, NULL, 'paid'", '42, 7, 1, NULL'])
    assert.equal((await on.a.run(`INSERT INTO purchase VALUES (${row})`)).code, '23502', row);
});

// pg의 연결처럼 { rowCount }를 돌려주고, 오류에는 code와 constraint를 담는다.
const asClient = (link) => ({
  query: async (sql, values) => {
    const { code, rows, message } = await link.run(s.fill(sql, values));
    if (code === '00000') return { rowCount: rows.length, rows: rows.map(([bought]) => ({ bought })) };
    throw Object.assign(new Error(message), { code, constraint: message.match(/constraint "([^"]+)"/)?.[1] });
  },
});

test('고정 한도 문장에 0과 음수를 그대로 보내면 0은 1줄, 음수는 23514다', async () => {
  for (const [start, quantity, second, totals] of [[undefined, 0, 1, [0]], [2, 0, 1, [2]], [undefined, -1, '23514', []], [2, -1, '23514', [2]]])
    assert.deepEqual(await s.buyAlone(on, { ...book, quantity, start }), { second, totals }, `${start} + ${quantity}`);
});

test('0개 주문은 합계 문장을 지나지만 주문 상품의 수량 제약에 걸린다', async () => {
  await s.resetOrders(on.watch);
  assert.equal((await on.a.run(s.insertOrder(s.FIRST_ORDER, 0))).code, '23514');
  await s.resetOrders(on.watch);
});

test('집계 조회에는 FOR UPDATE를 붙일 수 없다', async () => {
  assert.equal((await on.a.run(`${COUNT} FOR UPDATE`)).code, '0A000');
});

test('원고의 앱 코드는 23514와 0줄을 모두 false로 바꾸고, 다른 오류는 던진다', async () => {
  const code = `const ADD_TOTAL = ${JSON.stringify(UPSERT)};\n${source('두 가지 답을')}`;
  const { addTotal } = await import(`data:text/javascript,${encodeURIComponent(code)}`);
  const tx = asClient(on.a);
  await s.resetTotal(on.watch, { table: TABLE });
  assert.equal(await addTotal(tx, [42, 7, 3]), false);
  assert.equal(await addTotal(tx, [42, 7, 2]), true);
  assert.equal(await addTotal(tx, [42, 7, 1]), false);
  for (const wrong of [0, -1, undefined, NaN]) await assert.rejects(addTotal(tx, [42, 7, wrong]), RangeError, String(wrong));
  assert.deepEqual(await s.totals(on.watch), [2]);
  await s.resetTotal(on.watch, { table: TABLE.replace('purchase_limit', 'other_rule') });
  await assert.rejects(addTotal(tx, [42, 7, 3]), { code: '23514' });
});

test('한도를 넘은 회원 찾기: 겹친 주문만 나오고, 고친 뒤에는 비어 있다', async () => {
  const [find] = parts(source('한도를 넘은'));
  await s.resetOrders(on.watch);
  assert.deepEqual(await on.watch.query(find), []);
  await s.countThenInsert(on, { level: s.RC });
  const [[customer, bought, orders], ...rest] = await on.watch.query(find);
  assert.deepEqual([customer, bought, orders, rest.length], ['42', '4', '2', 0]);
  // 한 주문에 같은 상품이 두 줄이어도 주문은 한 건이다.
  await s.resetOrders(on.watch);
  await on.watch.query(s.insertOrder(s.FIRST_ORDER));
  await on.watch.query(`INSERT INTO order_item VALUES (${s.FIRST_ORDER + 1}, ${s.FIRST_ORDER}, ${s.PRODUCT}, 2, 15000)`);
  assert.deepEqual((await on.watch.query(find)).map((row) => row.slice(0, 3)), [['42', '4', '1']]);
  await s.resetOrders(on.watch);
  await on.watch.query(insertOrder(s.FIRST_ORDER));
  assert.deepEqual(await on.watch.query(find), []);
});

test('어긋난 합계 찾기: 처리 중인 주문은 나오지 않고, 합계를 빠뜨린 변경만 나온다', async () => {
  const [compare] = parts(source('주문과 어긋난'));
  await s.resetOrders(on.watch);
  await s.resetTotal(on.watch, { table: TABLE });
  await on.watch.query(`INSERT INTO purchase_total SELECT o.customer_id, i.product_id, sum(i.quantity) FROM orders o
    JOIN order_item i ON i.order_id = o.id WHERE i.product_id = 7 AND o.status <> 'cancelled' GROUP BY 1, 2 HAVING sum(i.quantity) <= 2`);
  assert.deepEqual(await on.watch.query(compare), []);
  await on.a.query('BEGIN');
  await s.buy(on.a, 2, UPSERT);
  await on.a.query(insertOrder(s.FIRST_ORDER));
  assert.deepEqual(await on.watch.query(compare), []);
  await on.a.query('COMMIT');
  assert.deepEqual(await on.watch.query(compare), []);
  await on.watch.query(`UPDATE orders SET status = 'cancelled' WHERE id = ${s.FIRST_ORDER}`);
  assert.deepEqual(await on.watch.query(compare), [['42', '', '2']]);
});

test('이미 넘은 회원이 있으면 채우는 문장이 23514로 끝난다', async () => {
  await s.countThenInsert(on, { level: s.RC });
  await s.resetTotal(on.watch, { table: TABLE });
  const { code } = await on.watch.run(`INSERT INTO purchase_total SELECT o.customer_id, i.product_id, sum(i.quantity) FROM orders o
    JOIN order_item i ON i.order_id = o.id WHERE i.product_id = 7 AND o.status <> 'cancelled' GROUP BY 1, 2`);
  assert.equal(code, '23514');
});

test('원고의 상황과 그림의 수량은 실험과 같다', async () => {
  const r = await s.countThenInsert(on, { level: s.RC });
  assert.equal(chapter.situation.facts[1].value, r.seen.map((n) => `${n}개`).join(', '));
  assert.equal(chapter.situation.facts[2].value, `${r.sold}개`);
  assert.match(chapter.animation.states[0].captions.at(-1), new RegExp(`${r.sold}개가 팔렸고`));
});
