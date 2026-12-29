// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/01-unknown-result');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-unknown', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-unknown-result/scenes.mjs', scene);
const cells = (index) => book.experimentRows(index).map(([, ...rest]) => rest);

test('표: 답이 없는 세 경우는 우리에게 똑같이 보인다', async () => {
  const rows = await run('silence');
  assert.deepEqual(rows.map((row) => [row.reply === null ? '답 없음' : '답 있음', row.look === 404 ? '없음' : '있음', `${row.later}건`]), cells(0));
});

test('표: 다시 보내는 방법마다 결제의 수가 다르다', async () => {
  const rows = await run('resend');
  assert.deepEqual(rows.map((row) => [row.status === 200 ? '성공' : `거절(${row.status})`, `${row.payments}건`]), cells(1));
});

test('같은 키가 겹치면 처리 중이라는 답을 받고 결제는 한 건이다', async () => {
  assert.deepEqual(await run('together'), { first: null, second: 409, third: 200, payments: 1 });
});

test('첫 응답을 되돌려주는 결제사에서는 500도 되풀이된다', async () => {
  assert.deepEqual(await run('replayed500'), [500, 500]);
});

test('답마다 다음 할 일이 정해진다', async () => {
  assert.deepEqual(await run('nextStep'), ['paid', 'declined', 'resend', 'resend', 'resend', 'look-up', 'look-up', 'paid']);
});

test('결과를 모르는 시도가 있으면 같은 주문의 새 시도를 막는다', async () => {
  assert.deepEqual(await run('attempts'), [1, '23505', 1, '23505']);
});

test('어디서 끊겨도 결제는 한 건을 넘지 않고, 오래된 시도는 보내지 않는다', async () => {
  assert.deepEqual(await run('recover'), {
    neverSent: ['resend', 'paid', 1],
    lostReply: ['resend', 'paid', 1],
    paidBut500: ['resend look-up', 'paid', 1],
    twoDaysOld: ['look-up', 'paid', 1],
    twoDaysOldNeverSent: ['look-up look-up', 'requesting', 0],
  });
});

test('가져간 뒤 기한이 지나면 보내지 않는다', async () => {
  assert.deepEqual(await run('paused'), { did: 'too-late', received: 0 });
});

test('시도 하나는 작업 하나만 가져가고, 정해진 결과는 덮이지 않는다', async () => {
  assert.deepEqual(await run('twoWorkers'), { taken: [0, 1], counts: [1, 0] });
});
