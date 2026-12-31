// 표를 진짜 Next.js와 Chrome으로 다시 잰다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { lostClicks, T1 } from './scenes.mjs';

test('표: JS가 오기 전과 붙은 뒤에 되는 일', async () => {
  assert.deepEqual(openChapter('web/00-overview').experimentRows(0), await T1());
});
test('JS가 오기 전에 누른 것은 나중에도 세지 않는다', async () => {
  assert.equal(await lostClicks(), '0');
});
