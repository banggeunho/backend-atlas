import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/05-feed');

test('표 1: 바뀐 상품과 다시 만들 조각', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('목록을 마지막에 바꾸면 옛 조각과 새 조각이 섞여 보이지 않는다', async () => {
  assert.deepEqual(await scenes.mixed(), ['1,1', '2,2']);
});
