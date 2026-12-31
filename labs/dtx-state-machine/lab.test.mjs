// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/06-state-machine');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-state-machine', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-state-machine/scenes.mjs', scene);

const words = (order) => {
  if (!order) return '없음';
  let paid = 0;
  return order.map((step) => {
    if (step.type === 'tell') return `${step.attempt}번 알림`;
    paid += 1;
    return `${paid}번 ${step.ok ? '승인' : '거절'}`;
  }).join(', ');
};

test('표: 앞 상태와 시도 번호를 함께 봐야 약속을 지킨다', async () => {
  const rows = Object.values(await run('generated')).map(({ count, example }) => [count ? `${count}개` : '없음', words(example)]);
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('같은 알림 둘이 겹쳐도 이력은 한 줄이다', async () => {
  assert.deepEqual(await run('sameEvent'), ['moved repeat 1']);
});

test('발송과 환불이 겹치면 하나만 된다', async () => {
  assert.deepEqual(await run('shipOrRefund'), [1]);
});

test('0줄이면 그 시도의 이력으로 되풀이와 이상한 일을 가른다', async () => {
  assert.deepEqual(await run('afterPaid'), { answers: ['repeat', 'repeat', 'ask', 'ask'], now: { attempt: 2, state: 'paid' }, history: ['1 failed', '2 retry', '2 paid'] });
});

test('CHECK는 없는 값만 막는다', async () => {
  assert.deepEqual(await run('check'), { piad: '23514', failed: 'ok', refunding: 'ok' });
});
