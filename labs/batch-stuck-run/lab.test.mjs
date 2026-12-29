// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/07-stuck-run');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-stuck', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-stuck-run/scenes.mjs', scene);

test('표: 일이 나아갈 때 보낸 신호만 셋을 모두 가른다', async () => {
  const found = (await run('judge')).map((row) => row.map((dead) => (dead ? '죽었다고 봄' : '살았다고 봄')));
  assert.deepEqual(found, book.experimentRows(0).map(([, ...cells]) => cells));
});

test('표: 확인하며 락을 쥐어야 사이에 끼어들지 못한다', async () => {
  const found = (await run('wake')).map(({ before: saved, between }) => {
    assert.deepEqual([between.saved, between.taken], [true, 2]);
    return [saved ? '저장됨' : '거절', between.waited ? '넘겨받기가 기다림' : '저장됨'];
  });
  assert.deepEqual(found, book.experimentRows(1).map(([, ...cells]) => cells));
});

test('둘이 함께 넘겨받아도 하나만 되고, 옛 세대의 신호와 끝맺음은 0줄이다', async () => {
  assert.deepEqual(await run('bothTake'), { first: 1, second: 0, oldBeat: 0, newBeat: 1, oldFinish: 0, newFinish: 1 });
});

test('FOR SHARE는 함께 저장하고 FOR UPDATE는 줄을 선다', async () => {
  assert.deepEqual(await run('together'), { share: false, update: true });
});

test('같은 트랜잭션에서 신호까지 보내면 데드락이 난다', async () => {
  assert.deepEqual(await run('beatInside'), ['40P01', 'ok']);
});
