// 두 표를 진짜 Next.js와 Chrome으로 다시 본다. 고친 방법은 모두 화면을 새로 그리지 않아야 한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('web/02-hydration');

test('표 1: 어긋난 값마다 붙은 뒤의 화면', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await T1());
});
test('표 2: 고친 방법마다 처음과 나중의 값', { timeout: 180_000 }, async () => {
  const rows = await T2();
  assert.deepEqual(book.experimentRows(1), rows);
  assert.ok(rows.every((row) => row.at(-1) === '그대로 씀'));
});
