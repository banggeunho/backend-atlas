// 표를 진짜 Next.js와 Chrome으로 다시 잰다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './scenes.mjs';

test('표: 그리는 방법마다 첫 HTML, API 요청, 새 가격이 보이는 때', { timeout: 180_000 }, async () => {
  assert.deepEqual(openChapter('web/01-rendering').experimentRows(0), await T1());
});
