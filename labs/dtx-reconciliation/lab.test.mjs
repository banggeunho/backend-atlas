// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/11-reconciliation');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-reconciliation', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-reconciliation/scenes.mjs', scene);
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);

test('표: 합계는 서로 지운 차이를 놓치고, 바로 견주면 안 온 것까지 올린다', async () => {
  const { gap, all, old } = await run('compare');
  assert.equal(gap, 0);
  assert.deepEqual([[0, 0], all, old].map(([real, wrong]) => [`${real}건 찾음`, `${wrong}건`]), cells(0));
});

test('표: 차이를 끝내며 정정하면 몇 번을 돌려도 한 번이다', async () => {
  const rows = (await run('fix')).map((row) => row.map((won) => `${won.toLocaleString('en-US')}원${won === 45000 ? '' : ' (틀림)'}`));
  assert.deepEqual(rows, cells(1));
});

test('한쪽에만 있는 것과 금액이 다른 것을 한 건씩 찾는다', async () => {
  assert.deepEqual(await run('kinds'), ['a refund 30 50', 'b charge 200 0', 'c charge 0 300', 'z refund 0 0']);
});

test('정정을 반영하면 차이가 사라지고, 또 바뀌면 남은 만큼만 정정한다', async () => {
  assert.deepEqual(await run('again'), { found: [1, 0, 1, 0], total: 60000 });
});

test('열린 차이는 거래마다 하나다', async () => {
  assert.deepEqual(await run('openOnce'), ['0 60000 found', '0 60000 explained', '0 70000 found']);
});

test('이미 정정됐거나 저절로 맞은 차이는 더하지 않는다', async () => {
  assert.deepEqual(await run('stale'), [[45000, 'fixed gone'], [45000, 'gone gone']]);
});
