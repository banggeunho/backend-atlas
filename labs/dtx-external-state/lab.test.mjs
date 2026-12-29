// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/08-external-state');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-external-state', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-external-state/scenes.mjs', scene);
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
const words = { requesting: '요청 중', paid: '결제됨', refunded: '환불됨' };

test('표: 답과 웹훅을 모두 잃으면 주기 조회만 찾는다', async () => {
  assert.deepEqual((await run('paths')).map((row) => row.map((state) => words[state])), cells(0));
});

test('표: 가장 나중에 물은 답만 적어야 옛 답이 덮지 않는다', async () => {
  const rows = (await run('overlap')).map((row) => row.map(([state, right]) => `${words[state]}${state === right ? '' : ' (틀림)'}`));
  assert.deepEqual(rows, cells(1));
});

test('묻고 있는 사이에 온 신호는 다시 확인하게 한다', async () => {
  assert.deepEqual(await run('signalWhileAsking'), { wrote: 0, state: 'refunded' });
});

test('같은 웹훅은 한 번만 신호가 되고, 모르는 상태는 계속 확인한다', async () => {
  assert.deepEqual(await run('repeat'), { checkNo: 1, state: 'unknown', waiting: true });
});

test('가져간 작업이 꺼져도 다시 확인하고, 다른 시도의 행은 그대로다', async () => {
  assert.deepEqual(await run('takenThenGone'), { tooEarly: null, states: ['paid', 'requesting'] });
});

test('작업 둘이 같은 결제를 함께 가져가지 않는다', async () => {
  assert.equal(await run('twoWorkers'), 1);
});
