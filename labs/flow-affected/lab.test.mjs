import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withSource } from '../flow-common/pg.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/09-affected');

test('표 1: 다시 센 범위와 틀린 묶음', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 고친 상품의 수와 다시 셀 묶음', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('다시 셀 묶음을 적는 SQL이 코드와 같은 묶음을 찾는다', { timeout: 180_000 }, () => withSource(async (db) => {
  const orders = scenes.makeOrders();
  db.run(`CREATE TABLE orders (product_id int, day int, amount int);
CREATE TABLE recount (day int, category int, PRIMARY KEY (day, category));
INSERT INTO orders VALUES ${orders.map(({ product, day, amount }) => `(${product},${day},${amount})`).join(',')}`);
  const sql = book.codeOf('다시 셀 묶음을 표에 적기').replace('$1', scenes.TARGET).replace('$2', scenes.categoryOf(scenes.TARGET)).replace('$3', 1);
  db.run(sql);
  db.run(sql);
  const found = db.rows('SELECT day, category FROM recount').map(([day, category]) => `${day} ${category}`);
  assert.deepEqual(new Set(found), await scenes.affectedGroups(orders));
}));
test('묶음을 적은 주문이 커밋되기 전에 꺼내면 기다렸다가 그 주문까지 센다', { timeout: 180_000 }, () => withSource(async (db) => {
  const mark = book.codeOf('다시 셀 묶음을 표에 적기').replace('$1', 2).replace('$2', 1).replace('$3', 1).replace(/;\s*$/, '');
  const race = async (sql) => {
    db.run('DROP TABLE IF EXISTS orders, recount; CREATE TABLE orders (product_id int, day int, amount int); CREATE TABLE recount (day int, category int, PRIMARY KEY (day, category)); INSERT INTO orders VALUES (2, 5, 100); INSERT INTO recount VALUES (5, 1)');
    const saving = db.later(['BEGIN', 'INSERT INTO orders VALUES (2, 5, 30)', sql, 'SELECT pg_sleep(2)', 'COMMIT']);
    await new Promise((resolve) => setTimeout(resolve, 900));
    db.run('DELETE FROM recount');
    const [sum] = db.one('SELECT sum(amount) FROM orders');
    await saving;
    return [Number(sum), Number(db.one('SELECT count(*) FROM recount')[0])];
  };
  assert.deepEqual(await race(mark), [130, 0]);
  assert.deepEqual(await race(mark.replace(/DO UPDATE[\s\S]*$/, 'DO NOTHING')), [100, 0]);
}));
