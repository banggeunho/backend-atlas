import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/07-states');
let ch;
before(async () => { ch = await startClickhouse();
  await scenes.prepare(ch);
});
after(() => ch.stop());

test('표 1: 열흘의 방문자를 내는 방법', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 읽은 줄과 크기', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('평균의 상태를 합치면 원본의 평균과 같다', { timeout: 60_000 }, async () => {
  const [right, merged] = await scenes.average(ch);
  assert.ok(Math.abs(right - merged) < 1e-9);
});
test('한 달을 바꿔도 다른 달의 상태는 남는다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.swapMonth(ch), ['2026-11-30', '2026-12-02']);
});
