import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/14-design-practice');
let ch;
before(async () => { ch = await startClickhouse();
  await scenes.prepare(ch);
});
after(() => ch.stop());

test('표 1: 처음 표와 고친 표', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('다시 보낸 묶음은 하루 합계에서도 한 번만 세고 원본과 맞는다', async () => {
  assert.equal(Number(await scenes.daily(ch)), Number(await scenes.original(ch)));
});
test('합계 표에 지문 설정이 없으면 다시 보낸 묶음이 합계에만 더해진다', async () => {
  assert.deepEqual(await scenes.withoutWindow(ch), [200, 400]);
});
test('한 달을 바꿀 때 다른 날도 함께 넣어야 줄을 잃지 않는다', { timeout: 60_000 }, async () => {
  assert.deepEqual([await scenes.repair(ch, true), await scenes.repair(ch, false)], [true, false]);
});
