// 누른 느낌을 진짜 Next.js와 Chrome으로 다시 잰다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './scenes.mjs';

test('표: 긴 계산을 하는 방법마다 누른 느낌', { timeout: 180_000 }, async () => {
  assert.deepEqual(openChapter('web/13-bundle').experimentRows(0), await T1());
});
test('느린 누름을 잰 화면과 단추, 번호와 함께 보낸다', async () => {
  const sent = [];
  const navigator = { sendBeacon: (to, body) => sent.push([to, JSON.parse(body)]) };
  const code = openChapter('web/13-bundle').codeOf('누름의 느림을 모으기').replace('export ', '');
  const { report } = await evaluate(code, { navigator }, ['report']);
  report({ name: 'LCP', id: 'a', value: 1, entries: [] });
  report({ name: 'INP', id: 'b', value: 412, navigationURL: 'https://shop.example/cup?from=mail', entries: [{ target: { id: 'pick' } }] });
  assert.deepEqual(sent, [['/vitals', { id: 'b', value: 412, page: 'https://shop.example/cup', button: 'pick' }]]);
});
