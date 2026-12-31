// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/05-resume');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-resume', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-resume/scenes.mjs', scene);

test('표: 위치가 앞서면 빠지고, 결과가 앞서면 두 번이다', async () => {
  const found = Object.values(await run('order')).map((times) => {
    const others = new Set(times.filter((_, i) => i !== 6));
    assert.equal(others.size, 1);
    return [`${times[6]}번`, `${[...others][0]}번`];
  });
  assert.deepEqual(found, book.experimentRows(0).map(([, ...cells]) => cells));
});

test('표: 여럿이 나누면 묶음마다의 상태만 남은 것을 안다', async () => {
  const found = (await run('parallel')).map((row) => row.map((n) => `${n}개`));
  assert.deepEqual(found, book.experimentRows(1).map(([, ...cells]) => cells));
});

test('커밋 전에 죽으면 둘 다 없고, 끝난 묶음은 다시 하지도 덮지도 않는다', async () => {
  const { afterCrash, lostReply, amounts } = await run('crash');
  assert.deepEqual(afterCrash, { done: [], sums: Array(10).fill(0), again: true });
  assert.deepEqual([lostReply, amounts], [false, [100]]);
});

test('규칙이 바뀌었으면 옛 실행을 이어받지 않는다', async () => {
  assert.deepEqual(await run('changed'), { candidates: { same: [1], changed: [], replaced: [] }, mixed: 800, fresh: 500 });
});
