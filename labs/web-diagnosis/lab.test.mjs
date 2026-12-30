// 고장 여섯을 진짜 Next.js와 Chrome으로 다시 잰다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './scenes.mjs';

test('표: 심은 고장마다 나온 신호와 가리킨 곳', { timeout: 180_000 }, async () => {
  assert.deepEqual(openChapter('web/14-diagnosis').experimentRows(0), await T1());
});
test('함께 시작한 조회 넷도 줄 선 조회로 가리키니 트레이스로 확인해야 한다', async () => {
  const { firstLook } = await openChapter('web/14-diagnosis').evaluate('가장 먼저 볼 곳', {}, ['firstLook']);
  const together = { page: '1', api: '1', redrawn: false, document: 900, calls: 4, js: 0, press: 0 };
  assert.equal(firstLook(together), '줄 선 조회');
});
