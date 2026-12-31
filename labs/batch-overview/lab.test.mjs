// 원고의 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/00-overview');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-overview', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());

test('표: 네 곳 가운데 어디서 끊겨도 다시 실행하면 같은 결과로 끝난다', async () => {
  assert.deepEqual(await lab.run('batch-overview/scenes.mjs'), book.experimentRows(0).map(([, ...cells]) => cells));
});
