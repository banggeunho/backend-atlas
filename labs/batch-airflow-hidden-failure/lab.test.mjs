// 원고의 코드와 표를 Airflow 3.4.1에서 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runScene } from '../airflow-common/lab.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('batch/14-airflow-hidden-failure');
const cellsOf = (index) => book.experimentRows(index).map(([, ...cells]) => cells);
const run = (scene) => runScene('node-pg-batch-airflow-hidden-failure', 'batch-airflow-hidden-failure/scenes.py', scene);
const NAMES = { '임시 표 만들기': 'make_table', '계산': 'calculate', '검증': 'verify', '공개': 'publish', '임시 표 지우기': 'drop_table' };

test('표: 지우는 방법에 따라 검증의 실패가 드러나거나 숨는다', () => assert.deepEqual(run('failures'), cellsOf(0)));
test('표: 건너뛰거나 오류를 삼켜도 DAG 실행은 성공이다', () => assert.deepEqual(run('skips'), cellsOf(1)));
test('실패가 없으면 지켜보는 태스크는 건너뛴다', () => assert.deepEqual(run('watcher'), ['success', 'skipped']));
test('그림: 검증만 clear하면 계산은 다시 돌지 않는다', () => {
  const { rows } = book.figureOf('검증만 clear하면 무엇이 다시 돌까?');
  const again = (column) => rows.filter((row) => (row.cells[column].text ?? row.cells[column]) === '다시').map((row) => NAMES[row.label]).sort();
  assert.deepEqual(run('cleared'), [again(0), again(1)]);
});
