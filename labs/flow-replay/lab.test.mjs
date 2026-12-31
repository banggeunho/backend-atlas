import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withSource } from '../flow-common/pg.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/10-replay');

test('표 1: 되살리는 방법 셋', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 따라잡는 데 걸리는 날', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('표의 이름을 바꾸면 화면이 읽는 이름이 새 표를 가리킨다', { timeout: 180_000 }, () => withSource(async (db) => {
  db.run('CREATE TABLE spend (v int); CREATE TABLE spend_new (v int); INSERT INTO spend VALUES (1); INSERT INTO spend_new VALUES (2)');
  db.run(book.codeOf('견준 뒤 표의 이름 바꾸기'));
  assert.deepEqual(db.one('SELECT (SELECT v FROM spend), (SELECT v FROM spend_old)'), ['2', '1']);
}));
test('이름을 바꾼 뒤 고치지 않은 두 집계는 엉뚱한 표에 쓰거나 실패한다', { timeout: 180_000 }, () => withSource(async (db) => {
  db.run('CREATE TABLE spend (v int); CREATE TABLE spend_new (v int); INSERT INTO spend VALUES (1); INSERT INTO spend_new VALUES (2)');
  db.run(book.codeOf('견준 뒤 표의 이름 바꾸기'));
  db.run('INSERT INTO spend VALUES (9)');
  assert.deepEqual(db.one('SELECT (SELECT count(*) FROM spend), (SELECT count(*) FROM spend_old)'), ['2', '1']);
  assert.throws(() => db.run('INSERT INTO spend_new VALUES (9)'), /spend_new/);
}));
