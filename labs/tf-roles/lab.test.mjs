// 표를 원고의 코드로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

test('표: 권한을 준 역할마다 멈추는 곳과 신분증의 조건마다 들어오는 곳', () => {
  const book = openChapter('infra-code/11-roles');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
