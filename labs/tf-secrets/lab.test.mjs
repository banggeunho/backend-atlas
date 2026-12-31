// 표를 진짜 Terraform으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, withoutVariable } from './scenes.mjs';

test('표: 넣는 방법마다 비밀번호가 남는 곳과, 고친 뒤에도 남는 곳', () => {
  const book = openChapter('infra-code/13-secrets');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
test('쓰고 버리는 값은 저장한 계획을 적용할 때 다시 줘야 한다', () => {
  const { code, err } = withoutVariable();
  assert.equal(code, 1);
  assert.match(err, /must also be set during the apply phase/);
});
