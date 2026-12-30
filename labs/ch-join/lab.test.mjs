import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/10-join');
let ch;
before(async () => { ch = await startClickhouse();
  await scenes.prepare(ch);
});
after(() => ch.stop());

test('표 1: 오른쪽에 둔 표와 메모리', { timeout: 120_000 }, async () => {
  // 메모리는 잴 때마다 조금 달라 표의 값과 40% 안에서 맞는지 본다
  const size = (row) => Number(row[1].match(/\d+/)[0]);
  const [seen, written] = [await scenes.T1(ch), book.experimentRows(0)];
  assert.deepEqual(seen.map((row) => row[0]), written.map((row) => row[0]));
  seen.forEach((row, index) => assert.ok(Math.abs(size(row) - size(written[index])) <= Math.max(10, size(written[index]) * 0.4), `${row}`));
});
test('표 2: 메모리 120MB 안에서', { timeout: 120_000 }, async () => {
  const shape = (rows) => rows.map(([label, end, file]) => [label, end, file === '0' || file === '·' ? file : '씀']);
  assert.deepEqual(shape(await scenes.T2(ch)), shape(book.experimentRows(1)));
});
test('두 조인과 사전은 같은 답을 내고, 파일에 나눠 쓰면 더 오래 걸린다', { timeout: 60_000 }, async () => {
  const sorted = async (sql) => (await ch.rows(sql)).map((row) => Object.values(row).join('|')).sort();
  const answer = await sorted(scenes.texts.SMALL_RIGHT);
  assert.equal(answer.length, 3);
  assert.deepEqual(await sorted(scenes.texts.BIG_RIGHT), answer);
  assert.deepEqual(await sorted(scenes.texts.LOOKUP), answer);
  const keep = { query_plan_join_swap_table: 'false' };
  assert.ok((await scenes.measure(ch, scenes.texts.BIG_RIGHT, keep)).ms > (await scenes.measure(ch, scenes.texts.SMALL_RIGHT, keep)).ms);
});
test('예전 버전에 맞춘 설정은 자리 바꾸기와 파일에 쓰기를 끈다', async () => {
  assert.deepEqual(await scenes.oldDefaults(ch), [['0.5', 'auto'], ['0', '0']]);
});
test('회원 번호가 50만을 넘어도 HASHED 사전은 읽힌다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.bigNumber(ch), [true, false]);
});
