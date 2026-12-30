import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withSource } from '../flow-common/pg.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/07-state');

test('표 1: 저장하는 방법과 끝의 합계', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 기한과 상태의 크기', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('그날의 줄이 없어도 금액을 잃지 않고, 아는 자리가 아니면 0줄을 고친다', { timeout: 180_000 }, () => withSource(async (db) => {
  db.run('CREATE TABLE daily_total (day date PRIMARY KEY, amount int); CREATE TABLE read_position (part int PRIMARY KEY, next_offset bigint); INSERT INTO read_position VALUES (0, 0)');
  const add = (amount, next, known) => book.codeOf('같은 DB 트랜잭션에 넣기').replace('$1', amount).replace('$2', "'2026-12-05'").replace('$3', next).replace('$4', 0).replace('$5', known);
  db.run(add(100, 100, 0));
  db.run(add(50, 200, 100));
  assert.deepEqual(db.one('SELECT (SELECT amount FROM daily_total), (SELECT next_offset FROM read_position)'), ['150', '200']);
  const undone = add(50, 200, 100).replace('COMMIT;', 'ROLLBACK;').replace(/;\s*ROLLBACK/, ' RETURNING part; ROLLBACK');
  assert.deepEqual(db.rows(undone), []);
}));
