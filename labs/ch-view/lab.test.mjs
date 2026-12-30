import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/06-view');
let ch;
before(async () => { ch = await startClickhouse(); });
after(() => ch.stop());

test('표 1: 원본에 한 일과 통계', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 통계를 채우는 방법', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('합치기 전에는 여러 줄이고 sum으로 읽으면 맞는다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.unsummed(ch), [true, '맞음']);
});
test('시간대를 적지 않으면 한국의 새벽 기록이 전날로 간다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.dayOf(ch), { plain: '2026-12-01', seoul: '2026-12-02' });
});
