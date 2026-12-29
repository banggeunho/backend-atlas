// 원고의 표와 코드를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { runScene } from '../airflow-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const NAME = 'node-pg-batch-design-practice';
const book = openChapter('batch/18-design-practice');
const cellsOf = (index) => book.experimentRows(index).map(([, ...cells]) => cells);
let lab;
before(async () => { lab = await startLab({ name: NAME, dbMemory: 192, appMemory: 64 }); });
after(() => lab?.stop());

test('표: 주문마다 버려야 나누는 횟수가 금액을 바꾸지 않는다', async () => {
  const found = await lab.run('batch-design-practice/scenes.mjs', 'fees');
  assert.deepEqual(found.map((row) => row.map((fee) => `${fee}원`)), cellsOf(0));
});
test('표: 일의 이름과 정정 순번으로 만든 키만 셋 다 맞다', async () => {
  const found = await lab.run('batch-design-practice/scenes.mjs', 'keys');
  const times = (n) => (n === 1 ? '한 번 지급' : '두 번 지급');
  assert.deepEqual(found.map(([lost, again, fix]) => [times(lost), times(again), fix === 2 ? '지급됨' : '무시됨']), cellsOf(1));
});
test('원고의 DAG는 전날을 정산하고, 검사가 실패하면 공개하지 않는다', () => {
  lab.stop();
  const { good, differs } = runScene(NAME, 'batch-design-practice/scenes.py', 'dag');
  assert.deepEqual(good, [['run 2026-12-28', 'check 8', 'publish 8'], 'success']);
  assert.deepEqual(differs, [['run 2026-12-28', 'check 8'], 'failed']);
});
