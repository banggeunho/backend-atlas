// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/02-missed-rows');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-missed', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-missed-rows/scenes.mjs', scene);

test('표: 겹치는 폭이 트랜잭션보다 길어야 빠지지 않는다', async () => {
  const found = await run('width');
  assert.deepEqual(found.map(({ stale, orphans }) => [`${stale}개`, `${orphans}개`]), book.experimentRows(0).map(([, ...cells]) => cells));
  assert.deepEqual(found.slice(0, 3).map(({ again }) => again), [0, 1, 101]);
});

test('시계가 느린 서버의 수정도 빠진다', async () => { assert.equal(await run('slowClock'), 1); });

test('끝나지 않은 트랜잭션 앞까지만 읽으면 다음에 모두 읽는다', async () => {
  assert.deepEqual(await run('safeUntil'), { first: [], second: [1, 101] });
});

test('표: 시작한 시각으로 채우면 마지막 가격이 버려진다', async () => {
  const found = await run('sameRow');
  assert.deepEqual(found.map((price) => [`${price}원`]), book.experimentRows(1).map(([, ...cells]) => cells));
});

test('지운 상품은 늦게 온 옛 가격이 되살리지 못한다', async () => {
  assert.deepEqual(await run('lateOld'), { deleted: true, orphans: 0 });
});

test('트리거는 빼먹은 수정과 지웠다는 표시를 드러낸다', async () => {
  assert.deepEqual(await run('touched'), { without: [], with: [1, 2], orphans: [2] });
});
