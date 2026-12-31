// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/10-verify');
const cellsOf = (index) => book.experimentRows(index).map(([, ...cells]) => cells);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-verify', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-verify/scenes.mjs', scene);

test('표: 검사마다 잡는 잘못이 다르다', async () => {
  const found = (await run('checks')).map((row) => row.map((caught) => (caught ? '잡음' : '놓침')));
  assert.deepEqual(found, cellsOf(0));
});

test('표: 공개하는 방법에 따라 화면이 읽는 것이 다르다', async () => {
  assert.deepEqual(await run('publish'), cellsOf(1));
});

test('다시 공개하면 0줄이고, 공개 번호를 모르는 화면은 두 실행을 더한다', async () => {
  assert.deepEqual(await run('retry'), { first: 1, again: 0, now: 8, oldReader: 4500, reader: '800,800,800' });
});

test('번호를 낮춰 되돌리면 옛 실행이 끼어들고, 새 번호로 복사하면 막힌다', async () => {
  assert.deepEqual(await run('rollback'), { lowered: 1, copied: 0, reader: '700,700,700', lost: 0 });
});

test('밖의 검사는 이레 안에서 공개되지 않은 날을 찾는다', async () => {
  assert.deepEqual(await run('missing'), ['2026-12-22', '2026-12-25']);
});
