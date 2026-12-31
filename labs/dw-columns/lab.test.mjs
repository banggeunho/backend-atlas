import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('warehouse/01-columns');

test('표 1: 고른 열마다 파일에서 읽은 양', async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 문서의 규칙으로 계산한 읽는 양과 금액', async () => {
  assert.deepEqual(book.experimentRows(1), await T2());
});
test('원고의 코드: 아주 적게 읽어도 10MB로 셈한다', async () => {
  const { priceOf } = await book.evaluate('고른 열로 읽을 양 셈하기', {}, ['priceOf']);
  assert.equal(priceOf(1), priceOf(10 * 2 ** 20));
  assert.ok(priceOf(11 * 2 ** 20) > priceOf(1));
});
