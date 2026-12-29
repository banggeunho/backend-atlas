// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/11-reprocess');
const cellsOf = (index) => book.experimentRows(index).map(([, ...cells]) => cells);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-reprocess', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-reprocess/scenes.mjs', scene);

test('표: 지금 요율로 다시 계산하면 맞던 날도 바뀐다', async () => {
  assert.deepEqual((await run('inputs')).map(({ all, right }) => [`${all}일`, `${right}일`]), cellsOf(0));
});

test('표: 저장하는 방법에 따라 지난날의 요율이 다르게 읽힌다', async () => {
  assert.deepEqual(await run('stores'), cellsOf(1));
});

test('정정 행은 한 번만 더해지고, 사라진 판매자는 0원 행이 있어야 차감된다', async () => {
  const { counts, paid, kept, total } = await run('corrections');
  assert.deepEqual(counts, [3, 2, 0, 0, 1]);
  assert.deepEqual(paid, [8700, 8700, 8700]);
  assert.deepEqual(kept, [9000, 9000, 8700]);
  assert.deepEqual(total, [9000, 9000, 0]);
});

test('기간이 겹치면 거절하고, 빈 날은 막지 않는다', async () => {
  assert.deepEqual(await run('overlap'), { code: '23P01', gap: 0 });
});
