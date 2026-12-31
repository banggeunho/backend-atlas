// 처음 안과 고친 안을 앞 장들의 실험으로 다시 잰다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './scenes.mjs';

test('표: 처음 안과 고친 안의 차이', { timeout: 400_000 }, async () => {
  assert.deepEqual(openChapter('web/15-design-practice').experimentRows(0), await T1());
});
