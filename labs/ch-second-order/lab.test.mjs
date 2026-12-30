import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startClickhouse } from '../ch-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('clickhouse/09-second-order');
let ch;
before(async () => { ch = await startClickhouse();
  await scenes.prepare(ch);
});
after(() => ch.stop());

test('표 1: 건너뛰기 인덱스와 읽은 줄', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1(ch));
});
test('표 2: 읽은 줄과 디스크', { timeout: 120_000 }, async () => {
  assert.deepEqual(book.experimentRows(1), await scenes.T2(ch));
});
test('더한 인덱스는 있던 줄에 저절로 만들어지지 않는다', { timeout: 60_000 }, async () => {
  assert.deepEqual(await scenes.onlyNew(ch), [0, true]);
  assert.deepEqual(await scenes.onlyNewProjection(ch), [0, 1]);
});
test('설정을 붙인 EXPLAIN에는 인덱스가 줄인 묶음이 보인다', { timeout: 60_000 }, async () => {
  const [kept, all] = await scenes.explained(ch);
  assert.ok(kept < all / 2, `${kept}/${all}`);
});
test('있던 줄의 인덱스는 합쳐질 때 생긴다', { timeout: 60_000 }, async () => {
  assert.equal(await scenes.afterMerge(ch), true);
});
