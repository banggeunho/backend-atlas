// 표를 진짜 Terraform의 계획으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

test('표: 가리키는 방법과, 모듈을 고친 종류마다 쓰는 쪽의 계획', () => {
  const book = openChapter('infra-code/06-modules');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
