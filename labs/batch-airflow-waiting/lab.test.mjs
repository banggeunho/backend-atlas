// 원고의 코드와 표를 Airflow 3.4.1의 스케줄러로 그대로 실행해 견준다. 태스크는 돌리지 않고 무엇을 골랐는지만 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runScene } from '../airflow-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('batch/13-airflow-waiting');
const cellsOf = (index) => book.experimentRows(index).map(([, ...cells]) => cells);
const settings = {
  PYTHONPATH: '/work/labs/airflow-common:/tmp/local',
  AIRFLOW__CORE__EXECUTOR: 'hold.HoldExecutor',
  AIRFLOW__SCHEDULER__TASK_INSTANCE_HEARTBEAT_TIMEOUT: '3600',
};
const run = (scene) => runScene('node-pg-batch-airflow-waiting', 'batch-airflow-waiting/scenes.py', scene, { settings, limit: 400 });

test('표: backfill의 수를 줄이거나 풀을 나눠야 오늘 정산이 시작한다', () => assert.deepEqual(run('doors'), cellsOf(0)));
test('표: 칸이 하나씩 나면 세 칸짜리는 우선순위가 높아도 못 들어간다', () => assert.deepEqual(run('crowd'), cellsOf(1)));
test('그림: 쉬거나 미룬 태스크는 풀의 칸을 놓는다', () => {
  const { shrunk, scheduled, ...open } = run('states');
  const { rows } = book.figureOf('기다리는 태스크도 칸을 쓸까?');
  assert.deepEqual(Object.entries(open).map(([state, slots]) => [`\`${state}\``, `${slots}칸`]), rows.map(({ label, cells }) => [label, cells[1].text]));
  assert.deepEqual([shrunk, scheduled], [12, 12]);
});
