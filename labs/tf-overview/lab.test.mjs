// 표를 진짜 Terraform의 계획으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './scenes.mjs';

test('표: 고친 한 줄마다 만들고 고치고 지우는 수', () => {
  assert.deepEqual(openChapter('infra-code/00-overview').experimentRows(0), T1());
});
