// 원고의 표를 그대로 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/00-overview');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-overview', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const words = ([stock, point, won]) => `재고 ${stock}, 포인트 ${point.toLocaleString('en-US')}, 청구 ${won.toLocaleString('en-US')}`;

test('표: 어디서 멈춰도 이어 가면 같은 결과가 된다', async () => {
  const rows = await lab.run('dtx-overview/scenes.mjs', 'all');
  assert.deepEqual(rows.map((row) => [words(row.stopped), words(row.resumed)]), book.experimentRows(0).map(([, ...rest]) => rest));
  assert.ok(rows.every((row) => row.mode === 'finished' && row.shipped === 1));
  assert.deepEqual(rows.map((row) => row.asked), [1, 1, 2, 2, 1]);
});
