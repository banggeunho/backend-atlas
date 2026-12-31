// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/07-stuck-states');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-stuck-states', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-stuck-states/scenes.mjs', scene);
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);

test('표: 닫힌 것을 확인하고 풀어야 돈만 받은 주문이 없다', async () => {
  const words = { closed: '취소', late_paid: '돈만 받음', paid: '입금 확인' };
  assert.deepEqual((await run('deposit')).map((row) => row.map((state) => words[state])), cells(0));
});

test('표: 엔진은 저장하기 전에 꺼진 단계를 다시 부른다', async () => {
  const rows = (await run('engine')).map(([bare, keyed]) => {
    assert.equal(bare.calls, keyed.calls);
    return [`${bare.calls}번`, `${bare.paid}번 청구`, `${keyed.paid}번 청구`];
  });
  assert.deepEqual(rows, cells(1));
});

test('알림이 어느 자리에 끼어들어도 완료로 끝난다', async () => {
  assert.deepEqual(await run('notice'), ['paid', 'paid', 'paid', 'paid']);
});

test('작업 둘은 서로 다른 행을 가져가고 이른 행은 두고 간다', async () => {
  assert.deepEqual(await run('take'), { taken: [1, 2], more: 0 });
});

test('닫힌 뒤에 온 입금도 기록에 남는다', async () => {
  assert.deepEqual(await run('late'), ['closed', 'late_paid']);
});

test('다시 볼 시각은 미뤄져도 상태에 들어간 시각은 그대로다', async () => {
  assert.deepEqual(await run('entered'), { sameEntered: true, nextMoved: true });
});
