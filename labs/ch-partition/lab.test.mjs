import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/02-partition');
let ch;
before(async () => { ch = await startClickhouse(); });
after(() => ch.stop());

test('표 1: 나눈 단위와 읽은 줄', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 1년 치를 한 번에 넣기', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('10월의 파티션을 지우면 11월부터 남는다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.dropMonth(ch), { c: 59_000, first: '2026-11-01 00:00:00' });
});
test('덩이가 작으면 같은 1년 치도 날마다 나눈 표에 들어간다', { timeout: 60_000 }, async () => {
  assert.equal(await scenes.smallBlocks(ch), true);
});
