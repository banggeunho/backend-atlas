import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withSource } from '../flow-common/pg.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/13-diagnosis');

test('표 1: 구간마다 어디까지 왔는지', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 밀린 양과 화면의 늦음', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('슬롯을 보는 조회가 접속 여부와 밀린 크기를 돌려준다', { timeout: 180_000 }, () => withSource(async (db) => {
  db.run("SELECT pg_create_logical_replication_slot('feed', 'test_decoding'); CREATE TABLE t AS SELECT generate_series(1, 20000) AS v");
  const [slot, active, behind] = db.one(book.codeOf('옮기는 쪽이 어디까지 읽었는지 보기'));
  assert.deepEqual([slot, active], ['feed', 'f']);
  assert.match(behind, /^\d+ kB$/);
}));
