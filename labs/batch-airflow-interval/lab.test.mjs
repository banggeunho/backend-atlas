// 원고의 코드와 표를 Airflow 3.4.1에서 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runScene } from '../airflow-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('batch/12-airflow-interval');
const cellsOf = (index) => book.experimentRows(index).map(([, ...cells]) => cells);
const run = (scene) => runScene('node-pg-batch-airflow-interval', 'batch-airflow-interval/scenes.py', scene);

test('표: 일정을 적는 방법마다 받는 구간이 다르다', () => assert.deepEqual(run('values'), cellsOf(0)));
test('cron 문자열만 적으면 시각 방식이 된다', () => {
  assert.deepEqual(run('kinds'), { by_string: 'CronTriggerTimetable', settlement: 'CronDataIntervalTimetable' });
});
test('표: 멈췄다 켜거나 일정을 바꾸면 빠지는 날', () => assert.deepEqual(run('gaps'), cellsOf(1)));
test('그림: 손으로 실행하면 받는 구간', () => {
  assert.deepEqual(run('manual'), { by_string: [true, true, false], settlement: [true, false, true] });
});
test('backfill에 시간대를 적지 않으면 하루가 빠진다', () => assert.deepEqual(run('backfill'), [2, 1]));
test('0건으로 성공한 날은 실행을 지운 뒤 backfill해야 하루 구간을 받는다', () => {
  const settings = { AIRFLOW__CORE__MIN_SERIALIZED_DAG_UPDATE_INTERVAL: '0' };
  const found = runScene('node-pg-batch-airflow-interval', 'batch-airflow-interval/scenes.py', 'repair', { settings });
  const [day27, empty, day28] = [['27일 0시', '28일 0시'], ['28일 0시', '28일 0시'], ['28일 0시', '29일 0시']];
  assert.deepEqual(found, [[day27, empty], [day27, empty], [day27, day28]]);
});
test('빈 구간이면 바로 실패한다', () => assert.deepEqual(run('guard'), ['2026-12-28', [true, true]]));
