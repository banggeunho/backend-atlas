// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/04-tcc');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-tcc', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-tcc/scenes.mjs', scene);
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);

test('표: 끝난 예약도 행을 남겨야 늦은 예약을 거른다', async () => {
  const rows = (await run('arrivals')).map((row) => row.map(([onHand, held]) => `가진 ${onHand}, 묶인 ${held}`));
  assert.deepEqual(rows, cells(0));
});

test('표: 결제 중이라고 적어야 결과가 늦어도 재고가 남는다', async () => {
  const rows = (await run('expiry')).map((row) => row.map((ok) => (ok ? '예약 확정' : '확정 못 함')));
  assert.deepEqual(rows, cells(1));
});

test('주문 둘이 마지막 한 개를 예약하면 하나만 된다', async () => {
  assert.deepEqual(await run('last'), { got: [false, true], numbers: [1, 1], rows: 1 });
});

test('예약과 취소가 함께 와도 묶인 것이 남지 않는다', async () => {
  assert.deepEqual(await run('crossing'), ['10,0']);
});

test('결제 시작과 만료는 한쪽만 된다', async () => {
  assert.deepEqual(await run('startOrExpire'), { started: true, late: false, expired: 1, numbers: [10, 1] });
});

test('늦게 온 취소는 결제 중인 예약을 풀지 못한다', async () => {
  assert.deepEqual(await run('lateCancel'), { kept: [10, 1], different: false, failed: [10, 0] });
});

test('취소 기록을 일찍 지우면 늦은 예약이 다시 묶인다', async () => {
  assert.deepEqual(await run('forgotten'), { reserved: true, numbers: [10, 1] });
});
