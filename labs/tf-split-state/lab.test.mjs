// 표를 진짜 Terraform으로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { onlyDb, T1, T2 } from './scenes.mjs';

test('표: 나누는 방법마다 닿는 자원과, 위를 고쳤을 때의 아래', () => {
  const book = openChapter('infra-code/05-split-state');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
test('내보내기를 남기고 DB만 지우면 위의 계획이 멈춘다', () => assert.equal(onlyDb(), '오류로 멈춤'));
