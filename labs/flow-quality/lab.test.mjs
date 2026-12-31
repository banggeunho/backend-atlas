import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withSource } from '../flow-common/pg.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('data-flow/12-quality');

test('표 1: 고장 다섯과 검사', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 줄 수의 기준과 헛알림', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('겹친 줄을 찾는 조회는 두 번 든 판매자만 돌려준다', { timeout: 180_000 }, () => withSource(async (db) => {
  db.run("CREATE TABLE daily_sales (seller_id int, day date); INSERT INTO daily_sales VALUES (1, '2026-12-19'), (2, '2026-12-19'), (2, '2026-12-19'), (3, '2026-12-18'), (3, '2026-12-19')");
  assert.deepEqual(db.rows(book.codeOf('열쇠가 겹친 줄 찾기').replace('$1', "'2026-12-19'")), [['2', '2']]);
}));
