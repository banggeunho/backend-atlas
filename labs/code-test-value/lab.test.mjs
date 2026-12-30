// 고치지 않은 코드에서는 두 테스트가 모두 통과하고, 고친 셋은 정말 같은 답을 내는지부터 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { passes, T1, T2 } from './scenes.mjs';

const book = openChapter('code-structure/09-test-value');
test('원고의 두 테스트는 맞는 코드에서 통과한다', async () => {
  for (const title of ['부른 방법을 보는 테스트', '결과를 보는 테스트']) assert.equal(await passes(title), true, title);
});
test('표: 같은 일을 하는 고침', async () => assert.deepEqual(book.experimentRows(0), await T1()));
test('표: 심은 버그', async () => assert.deepEqual(book.experimentRows(1), await T2()));
