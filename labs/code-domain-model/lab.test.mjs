// 두 표를 다시 얻고, 전이 표가 막는 것과 없는 이름을 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { move, pairs, plainErrors, T1, T2 } from './scenes.mjs';

const book = openChapter('code-structure/06-domain-model');
test('표: 상태마다 할 수 있는 일', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 컴파일러가 찾은 실수', () => {
  assert.deepEqual(plainErrors(), []);
  assert.deepEqual(book.experimentRows(1), T2());
});

test('원고의 코드: 적힌 길만 간다', () => {
  for (const { from, act, right } of pairs()) {
    if (right) assert.equal(move(from, act), right);
    else assert.throws(() => move(from, act), /할 수 없음/);
  }
  assert.throws(() => move('paid', 'toString'), /할 수 없음/);
});
