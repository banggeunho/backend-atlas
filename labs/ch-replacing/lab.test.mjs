import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/05-replacing');
let ch;
before(async () => { ch = await startClickhouse(); });
after(() => ch.stop());

test('표 1: 읽는 방법과 답', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 표를 만든 방법과 FINAL의 답', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('지운 표시는 늦게 온 옛 값에도 되살아나지 않는다', { timeout: 60_000 }, async () => {
  assert.equal(await scenes.removed(ch), 0);
});
test('다른 칸의 줄은 합쳐지지 않고 FINAL이 골라 준다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.acrossPartitions(ch), [2, 1, 2]);
});
test('고친 때가 같으면 FINAL은 나중 것을 남기고, argMax는 NULL을 건너뛴다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.ties(ch), [1500, 1000]);
});
