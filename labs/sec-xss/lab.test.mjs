// 표는 진짜 Chrome에서 본 결과(result.json)와 견주고, 원고의 코드는 그대로 돌린다.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1, T2 } from './rows.mjs';

const book = openChapter('security/11-xss');

test('표: 놓인 자리와 CSP', () => {
  assert.deepEqual(book.experimentRows(0), T1());
  assert.deepEqual(book.experimentRows(1), T2());
});

test('원고의 코드: 자리에 맞게 바꾼다', async () => {
  const { forText, forLink, forScript } = await book.evaluate('놓이는 자리에 맞게 바꾸기', {}, ['forText', 'forLink', 'forScript']);
  assert.equal(forText('<b>"3 < 5" & \'예\'</b>'), '&lt;b&gt;&quot;3 &lt; 5&quot; &amp; &#39;예&#39;&lt;/b&gt;');
  assert.deepEqual(['https://shop.example/a', 'javascript:run()', ' JavaScript:run()', '/그냥 글'].map(forLink), ['https://shop.example/a', '#', '#', '#']);
  assert.equal(forScript({ a: '</script>' }), '{"a":"\\u003c/script>"}');
  assert.deepEqual(JSON.parse(forScript({ a: '</script>' })), { a: '</script>' });
});

test('원고의 코드: 응답마다 다른 값을 스크립트에 적는다', async () => {
  const once = () => book.evaluate('응답마다 새 값으로 허락하기', { randomBytes }, ['nonce', 'policy', 'tag']);
  const [one, two] = [await once(), await once()];
  assert.notEqual(one.nonce, two.nonce);
  assert.ok(one.policy.startsWith(`script-src 'nonce-${one.nonce}' 'strict-dynamic'; object-src 'none'`));
  assert.ok(one.tag.includes(`nonce="${one.nonce}"`));
});
