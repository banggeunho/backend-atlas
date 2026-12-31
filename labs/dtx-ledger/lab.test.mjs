// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/10-ledger');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-ledger', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-ledger/scenes.mjs', scene);

test('표: 검사마다 찾는 잘못이 다르다', async () => {
  const { none, open, ...found } = await run('checks');
  const rows = Object.values(found);
  assert.deepEqual([none, open], [[0, 0, 0], [0, 0, 0]]);
  assert.deepEqual(rows.map((row) => row.map((count) => (count ? '찾음' : '-'))), book.experimentRows(0).map(([, ...rest]) => rest));
});

test('겹친 거래도 잔액을 넘기지 않고 같은 출처는 한 번이다', async () => {
  assert.deepEqual(await run('overlap'), { two: ['saved', 'short'], same: ['exists', 'saved'], balance: 5000, wrong: 0 });
});

test('보류는 한 번만 끝나고, 같은 출처의 다른 금액은 드러난다', async () => {
  assert.deepEqual(await run('guards'), { answers: ['saved', 'saved', 'mismatch', 'mismatch', 'exists'], balance: 2000 });
});

test('기초 잔액은 옛 코드가 내려간 뒤에 적어야 맞는다', async () => {
  assert.deepEqual(await run('opening'), [1, 0]);
});

test('맞지 않는 보류를 끝내지 못하고, 잔액 행이 사라진 회원도 찾는다', async () => {
  assert.deepEqual(await run('wrongHolds'), {
    answers: ['wrongHold', 'saved', 'wrongHold', 'wrongHold', 'saved', 'saved', 'saved', 'noWallet'],
    broken: 'error', left: 0, lostWallet: ['member:1', 'member:2'],
  });
});
