// 표를 진짜 Terraform으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { lostTogether, T1, T2, untainted } from './scenes.mjs';

test('표: 오류로 멈춘 뒤와 멈춘 방법마다의 상태와 다음 계획', () => {
  const book = openChapter('infra-code/09-partial');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
test('표시를 떼면 살아 있는 서버를 다시 만들지 않는다', () => {
  assert.equal(untainted(), '그대로');
});
test('함께 만들던 것은 갑자기 꺼지면 모두 상태에 없다', () => assert.equal(lostTogether(), 0));
