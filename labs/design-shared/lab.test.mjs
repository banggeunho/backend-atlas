import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withSource } from '../flow-common/pg.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/11-shared');

test('표 1: 기능을 켤수록 필요한 연결', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('표 2: 느려졌을 때와 나눠 둔 몫', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2());
});
test('역할의 한도를 넘은 연결은 기다리지 않고 오류를 받는다', { timeout: 180_000 }, () => withSource(async (db) => {
  db.run('CREATE ROLE worker LOGIN');
  db.run(book.codeOf('미룰 일의 몫에 끝 두기').replace('40', '1'));
  const holding = db.later(['SELECT 1', '\\connect postgres worker', 'SELECT pg_sleep(3)']);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await assert.rejects(db.later(['\\connect postgres worker', 'SELECT 1']), /too many connections for role/);
  await holding;
}));
