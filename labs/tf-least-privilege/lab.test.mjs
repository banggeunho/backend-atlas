// 표를 원고의 코드로 다시 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2, unopened } from './scenes.mjs';

test('표: 좁힌 방법마다, 역할을 만드는 권한마다 할 수 있는 일', () => {
  const book = openChapter('infra-code/12-least-privilege');
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});
test('한도를 떼는 일은 허용한 곳이 없어도 거부된다', () => assert.equal(unopened(), false));
