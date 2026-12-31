import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withSource } from '../flow-common/pg.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/04-stock-hold');

test('표 1: 잡아 두는 시간과 판매', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('늦은 승인 다섯이 함께 와도 남은 두 개만큼만 되살아난다', { timeout: 180_000 }, async () => {
  assert.deepEqual(await scenes.revive(), { available: 0, paid: 2 });
});
test('같은 늦은 승인이 두 번 오면 두 번째는 0줄이고 확정은 그대로다', { timeout: 180_000 }, () => withSource(async (db) => {
  db.run("CREATE TABLE stock (product_id int PRIMARY KEY, available int); CREATE TABLE hold (order_id int PRIMARY KEY, product_id int, state text); INSERT INTO stock VALUES (1, 2); INSERT INTO hold VALUES (31, 1, 'expired')");
  const approve = () => db.rows(book.codeOf('늦은 승인이 오면 다시 잡아 보기').replace('$1', 31).replace('$1', 31).replace(/;\s*$/, ' RETURNING order_id')).length;
  assert.deepEqual([approve(), approve()], [1, 0]);
  assert.deepEqual(db.one('SELECT (SELECT state FROM hold), (SELECT available FROM stock)'), ['paid', '1']);
}));
