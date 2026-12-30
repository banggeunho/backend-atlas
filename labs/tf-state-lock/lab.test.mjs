// 표를 진짜 Terraform으로 다시 만들어 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

test('표: 함께 적용할 때의 락과, 상태를 두는 곳', () => {
  const book = openChapter('infra-code/04-state-lock');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
