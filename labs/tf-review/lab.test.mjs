// 표를 진짜 Terraform의 계획으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { review, T1, T2 } from './scenes.mjs';

test('표: 저장한 계획과 다시 세운 계획, 지우는 것을 찾는 검사', () => {
  const book = openChapter('infra-code/08-review');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
test('바꿀 것이 하나도 없는 계획은 지나간다', () => assert.deepEqual(review({}), { stop: [], look: [] }));
