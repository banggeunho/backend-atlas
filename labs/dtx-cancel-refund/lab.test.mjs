// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/09-cancel-refund');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-cancel-refund', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-cancel-refund/scenes.mjs', scene);

test('표: 반품 번호로 가려야 같은 반품은 한 번, 다른 반품은 두 번이다', async () => {
  const right = [15000, 30000];
  const rows = (await run('clicks')).map((row) => row.map((won, i) => `${won.toLocaleString('en-US')}원${won === right[i] ? '' : ' (틀림)'}`));
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('다른 반품 둘이 겹쳐도 결제 금액을 넘지 않는다', async () => {
  assert.deepEqual(await run('limit'), ['over saved']);
});

test('답을 모르는 환불은 빼고, 실패한 환불은 계좌로 다시 돌려준다', async () => {
  assert.deepEqual(await run('left'), { left: 15000, over: 'over', afterFailure: 30000, byBank: 'saved', again: 'exists' });
});

test('같은 반품의 카드와 포인트는 한 행씩이고, 금액이 다르거나 포인트를 넘으면 거절한다', async () => {
  assert.deepEqual(await run('methods'), ['saved', 'saved', 'exists', 'exists', 'mismatch', 'over']);
});
