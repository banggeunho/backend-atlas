// 원고의 표와 코드를 그대로 실행해 견준다. 옛 코드와 새 코드가 서로의 메시지를 어떻게 읽는지 본다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startLab } from '../kafka-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const SCENES = 'kafka-event-schema/scenes.mjs';
const book = openChapter('kafka/14-event-schema');
let lab;
before(async () => { lab = await startLab({ name: 'node-kafka-event-schema', memory: 170, heap: 96, appMemory: 160 }); });
after(() => {
  const killed = lab?.oomKilled();
  lab?.stop();
  assert.deepEqual(killed, []);
});

test('표: 더하기만 양쪽이 맞게 읽고, 단위를 바꾸면 오류 없이 틀린다', async () => {
  const { add, object, unit, dollars } = await lab.run(SCENES, 'matrix');
  assert.deepEqual([add, object, unit], book.experimentRows(0).map(([, ...cells]) => cells));
  assert.equal(dollars, 100);
});

test('코드: 보내는 쪽을 되돌려도 남은 메시지에서 막히고, 두 모양을 읽게 고치면 풀린다', async () => {
  const { stuck, both, shapes, refused } = await lab.run(SCENES, 'rollback');
  assert.deepEqual(stuck, { done: [0], failed: [1], committed: 1 });
  assert.deepEqual(both, { done: [1, 2, 3], failed: [], committed: 4 });
  assert.deepEqual(shapes, Array(3).fill({ value: 10_000, currency: 'KRW' }));
  assert.equal(refused, 1);
});

test('본문: 옛 필드를 읽는 코드까지 지우면 다시 읽을 때 실패한다', async () => {
  const { onlyNew, fallback } = await lab.run(SCENES, 'narrow');
  assert.deepEqual(onlyNew, ['실패', '맞게 계산', '맞게 계산']);
  assert.deepEqual(fallback, ['맞게 계산', '맞게 계산', '맞게 계산']);
});
