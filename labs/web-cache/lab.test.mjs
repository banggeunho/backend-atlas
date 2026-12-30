// 겹마다 보이는 가격을 진짜 Next.js와 Chrome으로 다시 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { promised, T1 } from './scenes.mjs';

test('표: 가격을 고친 뒤 겹마다 보이는 값', { timeout: 180_000 }, async () => {
  assert.deepEqual(openChapter('web/08-cache').experimentRows(0), await T1());
});
test('원고에 적은 cache-control이 실제 응답과 같다', { timeout: 180_000 }, async () => {
  const written = /cache-control: ([^]*?)\nage/.exec(openChapter('web/08-cache').codeOf('응답에 적힌 단서'))[1];
  assert.equal(written.replace(/\s+/g, ' '), await promised());
});
