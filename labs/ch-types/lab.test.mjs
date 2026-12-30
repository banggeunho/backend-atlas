import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/08-types');
let ch;
before(async () => { ch = await startClickhouse(); });
after(() => ch.stop());

test('표 1: 타입마다의 크기', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 순서와 압축 방법마다의 크기', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('원고의 표는 만들어지고 열마다 크기를 볼 수 있다', { timeout: 60_000 }, async () => {
  await ch.run(book.codeOf('타입을 맞춘 기록 표'));
  await ch.run("INSERT INTO events SELECT now(), 1, 2, 'view', 100, '/a' FROM numbers(1000)");
  const rows = await ch.rows(book.codeOf('열마다의 크기 보기'));
  assert.equal(rows.length, 6);
});
