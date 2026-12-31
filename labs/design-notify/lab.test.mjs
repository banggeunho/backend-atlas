import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withSource } from '../flow-common/pg.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/07-notify');

test('표 1: 가려내는 기준과 두 번 간 알림', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 급한 알림이 기다리는 시간', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('자리만 보면 실패한 알림도 이미 보낸 것으로 보인다', { timeout: 180_000 }, () => withSource(async (db) => {
  db.run(book.codeOf('보낸 알림을 적는 표'));
  db.run("INSERT INTO sent (key, state) VALUES ('7-ship-31', 'failed')");
  assert.deepEqual(db.rows(book.codeOf('보내기 전에 자리 잡기').replace('$1', "'7-ship-31'")), []);
}));
