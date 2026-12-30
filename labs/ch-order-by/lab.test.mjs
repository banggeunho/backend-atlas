import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/01-order-by');
let ch;
before(async () => { ch = await startClickhouse(); });
after(() => ch.stop());

test('표 1: 순서마다 읽은 줄', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 앞 열의 가짓수와 읽은 줄', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('한 시간이 묶음 두 개도 안 되면 굵게 자른 시간을 앞에 두어도 많이 읽는다', { timeout: 120_000 }, async () => {
  const [hour, seller] = await scenes.hourFirst(ch);
  assert.ok(hour > seller * 5, `${hour} ${seller}`);
});
