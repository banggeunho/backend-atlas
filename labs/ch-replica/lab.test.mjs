import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/12-replica');
let ch;
before(async () => { ch = await startClickhouse(); });
after(() => ch.stop());

test('표 1: 두 복제본에서 센 줄', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 둘째가 멈춘 동안 넣기', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('늦은 복제본은 대기열이 남은 표로 보이고, 따라잡으면 사라진다', { timeout: 60_000 }, async () => {
  const [names, late, after] = await scenes.lagging(ch, book.codeOf('늦은 복제본 찾기'));
  assert.deepEqual(late.map((row) => row.table), [names[1]]);
  assert.ok(late[0].queue_size >= 1);
  assert.deepEqual(after, []);
});
test('조건을 붙여 다시 보내면 둘 다 받은 뒤에만 성공이고 겹치지 않는다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.sendAgain(ch), [false, false, true, '1,000', '1,000']);
});
test('둘째가 꺼진 것이 알려지면 쓰지 않고 거절한다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.known(ch), [false, 0]);
});
