// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/05-saga');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-saga', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-saga/scenes.mjs', scene);
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
const DONE = ['finished 9 7000 45000 1'];
const UNDONE = ['undone 10 10000 0 0'];

test('표: 단계를 적어 두면 정한 자리에서 멈춰도 되돌린다', async () => {
  const rows = (await run('crashes')).map((row) => row.map(([stock, point]) => `재고 ${stock}, 포인트 ${point.toLocaleString('en-US')}`));
  assert.deepEqual(rows, cells(0));
});

test('표: 결과를 모르는 채 되돌리면 취소된 주문이 청구된다', async () => {
  const words = { undone: '주문 취소', finished: '주문 완료' };
  const rows = (await run('unknown')).map((row) => row.map(([mode, won]) => `${words[mode]}, ${won.toLocaleString('en-US')}원`));
  assert.deepEqual(rows, cells(1));
});

test('모든 자리에서 멈춰도 전부 끝나거나 전부 되돌려진다', async () => {
  assert.deepEqual(await run('everyPlace'), { approved: DONE, declined: UNDONE });
});

test('작업 둘이 함께 이어 가도 방향은 하나다', async () => {
  assert.deepEqual(await run('twoRunners'), { approved: DONE, declined: UNDONE });
});

test('거절된 요청이 늦게 또 닿아도 빠지지 않는다', async () => {
  assert.deepEqual(await run('lateDuplicate'), { mode: 'undone', late: 'refused', numbers: [10, 10000] });
});

test('돌려주기는 한 번만 더하고 남이 산 것을 되살리지 않는다', async () => {
  assert.equal(await run('others'), 8);
});

test('되돌리기가 실패하면 남아 있다가 이어진다', async () => {
  assert.deepEqual(await run('undoFails'), { stuck: ['back', 9, 7000], later: ['undone', 10, 10000] });
});

test('카드가 승인된 뒤에 거절되면 되돌리지 않는다', async () => {
  assert.deepEqual(await run('shipRefused'), { mode: 'forward', last: 'started', numbers: [9, 7000], charged: 45000 });
});

test('내용이 다른 요청과 돌려줄 행이 없는 요청을 성공으로 답하지 않는다', async () => {
  assert.deepEqual(await run('guards'), { answers: ['done', 'done', 'refused'], others: 10, failed: true, state: 'taken' });
});

test('옛 순서로 시작한 사가는 적어 둔 순서대로 끝난다', async () => {
  assert.deepEqual(await run('oldOrder'), { mode: 'finished', called: ['point', 'stock', 'card', 'ship'] });
});

test('새 이름의 단계는 모르는 서버가 건드리지 않고, 결제된 뒤에는 되돌리지 않는다', async () => {
  assert.deepEqual(await run('newName'), { old: ['forward', 'waiting'], mode: 'forward', charged: 45000, numbers: [9, 7000] });
});
