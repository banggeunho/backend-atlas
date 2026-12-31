import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/03-parts');
let ch;
before(async () => { ch = await startClickhouse(); });
after(() => ch.stop());

test('표 1: 한 번에 넣는 줄과 파트', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 모아 저장하는 방법과 답', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('합치기가 따라가지 못하면 상한에서 거절한다', { timeout: 60_000 }, async () => {
  const got = await scenes.refuse(ch);
  assert.equal(got.after, 20);
  assert.match(got.text, /Too many parts/);
});
test('원고의 코드는 정한 수가 차면 한 번에 보내고 비운다', async () => {
  const sent = [];
  const { add, flush } = await book.evaluate('줄의 수와 크기로 모아 넣기', { insert: async (batch) => { sent.push(batch.length); } }, ['add', 'flush']);
  for (let i = 0; i < 10_001; i += 1) await add({ i });
  await flush();
  await flush();
  await add({ page: 'x'.repeat(5_000_000) });
  assert.deepEqual(sent, [10_000, 1, 1]);
});
test('한 줄이 든 파트는 열마다 파일을 두지 않는다', { timeout: 60_000 }, async () => {
  assert.equal(await scenes.smallPart(ch), 'Compact');
});
