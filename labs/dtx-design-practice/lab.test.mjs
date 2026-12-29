// 원고의 표를 그대로 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/15-design-practice');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-design-practice', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());

test('표: 설계에서 하나를 빼면 어긋난다', async () => {
  const results = await lab.run('dtx-design-practice/scenes.mjs', 'designs');
  assert.ok(results.every((result) => result.orders === 200 && result.stockRight));
  assert.equal(results[0].refused, 18);
  assert.deepEqual(results.map(({ counts }) => counts.map((n) => `${n}건`)), book.experimentRows(0).map(([, ...rest]) => rest));
});

test('작업자가 겹쳐도 주문은 하나만 가져가고 재고는 한 번만 돌아온다', async () => {
  assert.deepEqual(await lab.run('dtx-design-practice/scenes.mjs', 'overlap'), { taken: 1, moved: [0, 1], stock: 1000 });
});

test('재고나 포인트가 모자라면 결제하지 않고, 잡아 둔 포인트가 없으면 발송하지 않는다', async () => {
  assert.deepEqual(await lab.run('dtx-design-practice/scenes.mjs', 'limits'), { placed: [true, true, false], stages: ['done', 'refused'], charged: [45000, 0], stock: 1, lost: 'confirm' });
});

test('키가 잊힌 뒤에는 조회만 해야 두 번 결제되지 않는다', async () => {
  assert.deepEqual(await lab.run('dtx-design-practice/scenes.mjs', 'old'), [[45000, 'done'], [90000, 'done']]);
});
