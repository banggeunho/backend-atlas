// 표를 진짜 Terraform의 계획으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

test('표: 어긋난 곳마다의 계획과, 답하는 방법마다 남는 것', () => {
  const book = openChapter('infra-code/01-drift');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
