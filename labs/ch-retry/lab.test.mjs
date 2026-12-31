import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/04-retry');
let ch;
before(async () => { ch = await startClickhouse(); });
after(() => ch.stop());

test('표 1: 다시 보낸 것과 남은 줄', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 묶음의 이름과 기억하는 수', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('응답을 두 번 잃어도 한 번만 들어간다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.sendWith(ch, 2), { tries: 3, rows: 1000 });
});
test('끝내 실패하면 오류를 던져 묶음을 버리지 않게 한다', { timeout: 60_000 }, async () => {
  await assert.rejects(scenes.sendWith(ch, 99), /응답을 잃음/);
});
test('조회로 옮길 때는 ORDER BY ALL이나 이름이 있어야 걸러 준다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.copyTwice(ch), { all: 1000, column: 2000, named: 1000 });
});
