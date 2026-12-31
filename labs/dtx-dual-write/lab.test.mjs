// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/02-dual-write');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-dual', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-dual-write/scenes.mjs', scene);

const ORDER = { placed: '완료', placing: '진행 중', null: '없음' };
test('표: 요청을 먼저 적은 순서만 멈춘 주문을 찾는다', async () => {
  const rows = (await run('traces')).map((row) => [ORDER[row.order], row.taken ? '줄어듦' : '그대로', row.pending ? '찾음' : '못 찾음']);
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('표: 두 기록이 모두 있어야 언제 멈춰도 한 번 줄어든다', async () => {
  const rows = (await run('records')).map((row) => row.map((n) => `${n}번`));
  assert.deepEqual(rows, book.experimentRows(1).map(([, ...rest]) => rest));
});

test('같은 요청이 겹쳐도 한 번 줄고 같은 답을 준다', async () => {
  assert.deepEqual(await run('together'), { answers: [true, true], taken: 1 });
});

test('실패한 요청이 뒤를 막지 않고, 다른 내용은 거절한다', async () => {
  assert.deepEqual(await run('queue'), { taken: [1, 2, 0], changed: '같은 번호에 다른 내용' });
});

test('품절이라는 답도 바뀌지 않는다', async () => {
  assert.deepEqual(await run('refused'), { first: false, again: false, order: 'cancelled', taken: 0, pending: 0 });
});

test('요청 하나가 실패해도 다음 것을 끝내고, 오래된 요청은 재고 서버도 거절한다', async () => {
  assert.deepEqual(await lab.run('dtx-dual-write/scenes.mjs', 'oneFails'), { states: ['requesting', 'done'], old: '너무 오래된 요청' });
});
