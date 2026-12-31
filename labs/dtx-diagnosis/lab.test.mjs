// 원고의 표를 그대로 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/14-diagnosis');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-diagnosis', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
const cases = (rows) => rows.map((row) => row.map((n) => `${n}건`));

test('표: 재시도를 켜 둔 채 조사하면 두 번 결제가 늘어난다', async () => {
  const { rows, after: restarted } = await lab.run('dtx-diagnosis/scenes.mjs', 'first');
  assert.deepEqual(cases(rows), cells(0));
  assert.deepEqual(restarted, rows.at(-1));
});

test('표: 모양으로 묶으면 신고하지 않은 주문까지 나온다', async () => {
  const { shapes, collected } = await lab.run('dtx-diagnosis/scenes.mjs', 'shapes');
  const of = Object.fromEntries(shapes.map((row) => [row.shape, [row.asked, row.total]]));
  assert.deepEqual(Object.keys(of).sort(), ['ok', 'over', 'stuck', 'waiting']);
  assert.deepEqual(cases(['over', 'stuck', 'waiting', 'ok'].map((shape) => of[shape])), cells(1));
  assert.deepEqual(collected, [['attempt', 'order-161'], ['attempt', 'retry-200'], ['webhook', 'waiting']]);
});

test('환불하면 더 받은 묶음에서 빠지고, 한쪽에만 있는 결제와 취소된 결제를 놓치지 않는다', async () => {
  const { shapes, cancelled } = await lab.run('dtx-diagnosis/scenes.mjs', 'sides');
  assert.deepEqual(shapes, { ok: 195, other: 1, stuck: 1, 'theirs only': 1, 'ours only': 1, waiting: 2 });
  assert.equal(cancelled, 'requesting');
});
