// 원고의 코드와 표를 Airflow 3.4.1에서 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runScene } from '../airflow-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/15-airflow-rerun');
const cellsOf = (index) => book.experimentRows(index).map(([, ...cells]) => cells);
const settings = { AIRFLOW__CORE__SIMPLE_AUTH_MANAGER_ALL_ADMINS: 'True', AIRFLOW__API_AUTH__JWT_SECRET: '0123456789abcdef'.repeat(4) };
const run = (scene) => runScene('node-pg-batch-airflow-rerun', 'batch-airflow-rerun/scenes.py', scene, { settings, limit: 300 });

test('표: 신호가 끊긴 옛 시도는 세대를 확인해야 멈춘다', () => {
  const found = run('overlap');
  console.log(JSON.stringify(found));
  assert.deepEqual(Object.values(found).map(([late, twice]) => [late, twice].map((n) => (n > 0 ? '있음' : '0개'))), cellsOf(0));
  // 재시도는 옛 시도가 적은 위치를 읽었고, 그때 옛 시도는 실패로 적혀 있었다.
  Object.values(found).forEach(([, , last, state]) => { assert.equal(Number(last), 3); assert.equal(state, 'failed'); });
});
test('표: clear하는 방법에 따라 진행 위치가 남거나 지워진다', () => {
  assert.deepEqual(run('kept').map((kept) => [kept ? '남음' : '지워짐']), cellsOf(1));
});
test('원고의 SQL은 PostgreSQL에서 세대가 다르면 0줄을 저장한다', async () => {
  const lab = await startLab({ name: 'node-pg-batch-airflow-rerun', dbMemory: 192, appMemory: 64 });
  try {
    lab.sql('CREATE TABLE runs (run_no int, generation int); INSERT INTO runs VALUES (1, 0); CREATE TABLE chunk_sums (run_no int, chunk_no int, amount int)');
    const sqlOf = (title, values) => values.reduce((sql, value) => sql.replace('%s', value), book.codeOf(title).split('"""')[1]);
    const claim = () => lab.sql(sqlOf('시작할 때 세대를 올리기', [1]));
    const save = (mine) => lab.sql(`${sqlOf('내 세대일 때만 저장하기', [7, 100, 1, mine])} RETURNING 1`);
    assert.deepEqual([claim(), claim(), save(1), save(2)], ['1', '2', '', '1']);
  } finally {
    lab.stop();
  }
});
