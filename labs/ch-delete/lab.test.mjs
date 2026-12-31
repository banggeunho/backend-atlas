import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/11-delete');
let ch;
before(async () => { ch = await startClickhouse();
  await scenes.prepare(ch);
});
after(() => ch.stop());

test('표 1: 방문자 한 명을 지운 뒤', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 하루 치를 지운 뒤', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('다시 쓴 뒤에도 옛 파트는 잠시 디스크에 남는다', async () => {
  assert.ok(await scenes.oldParts(ch) >= 10);
});
test('기한이 지난 하루는 파트째로 사라진다', { timeout: 60_000 }, async () => {
  await ch.run(book.codeOf('기한을 표에 적기'));
  await ch.run("INSERT INTO events_kept SELECT now() - toIntervalDay(number * 200), 1, number, 'view', '/a' FROM numbers(3)");
  await ch.run('OPTIMIZE TABLE events_kept FINAL');
  assert.equal((await ch.one('SELECT count() AS c FROM events_kept')).c, 1);
});
test('버린 파티션의 파일은 바로 사라지지 않는다', async () => {
  assert.ok(await scenes.dropped(ch) >= 1);
});
