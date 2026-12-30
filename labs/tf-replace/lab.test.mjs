// 표를 진짜 Terraform으로 다시 만들어 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

test('표: 다시 만드는 순서와, 지우기를 막는 장치가 듣는 때', () => {
  const book = openChapter('infra-code/02-replace');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
