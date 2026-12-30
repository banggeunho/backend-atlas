// 표를 진짜 Terraform의 계획으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

test('표: 번호와 이름, 옮겼다고 적은 것과 적지 않은 것', () => {
  const book = openChapter('infra-code/03-addresses');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
