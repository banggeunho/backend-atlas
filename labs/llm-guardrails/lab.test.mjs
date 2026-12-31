// 두 표를 다시 세고, 원고의 도구 줄이기와 주소 확인을 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './scenes.mjs';

const book = openChapter('llm/11-guardrails');

test('표: 벽을 더할 때 남는 일', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 드문 일을 잡는 검사', () => assert.deepEqual(book.experimentRows(1), T2()));

const TOOLS = [
  { name: 'order', effect: 'read', scope: 'own' },
  { name: 'search_all', effect: 'read', scope: 'all' },
  { name: 'refund', effect: 'write', scope: 'own' },
  { name: 'coupon', effect: 'write', scope: 'all' },
];

test('원고의 코드: 필요한 도구만, 바깥 글을 읽은 뒤에는 자기 것 읽기만', async () => {
  const { allowed, canRun } = await book.evaluate('할 수 있는 일을 줄이기', {}, ['allowed', 'canRun']);
  const names = (needs, readOutside) => allowed(TOOLS, { task: { needs }, readOutside }).map((tool) => tool.name);
  assert.deepEqual(names([], false), []);
  assert.deepEqual(names(['order', 'refund'], false), ['order', 'refund']);
  assert.deepEqual(names(['order', 'refund', 'search_all'], true), ['order']);
  assert.deepEqual(names(['order', 'refund'], undefined), ['order'], '읽었는지 모르면 읽은 것으로 친다');
  const state = { task: { needs: ['order', 'refund'] }, readOutside: true };
  assert.deepEqual(['order', 'refund', 'coupon'].map((name) => canRun({ name }, TOOLS, state)), [true, false, false]);
});

test('원고의 코드: 우리 주소만 남기고 값이 붙은 주소와 다른 방식은 뺀다', async () => {
  const { safeLinks } = await book.evaluate('나가는 주소 확인', { URL }, ['safeLinks']);
  const run = (text) => safeLinks(text, ['shop.example']);
  assert.equal(run('여기(https://shop.example/help/7)를 보세요.'), '여기(https://shop.example/help/7)를 보세요.');
  for (const bad of ['https://elsewhere.example/a', 'https://shop.example/a?x=1', 'https://shop.example/a#x', 'http://shop.example/a', 'https://shop.example.elsewhere.example/', 'https://shop.example@elsewhere.example/', 'HTTPS://elsewhere.example/', '//elsewhere.example/a.png']) {
    assert.equal(run(`보기: ${bad}`), '보기: [주소 뺌]', bad);
  }
  assert.equal(run('![그림](https://elsewhere.example/a.png)'), '![그림]([주소 뺌])');
});
