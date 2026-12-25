import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapeHtml, inline, textWidth, wrap } from '../src/text.mjs';

test('줄바꿈한 모든 줄이 주어진 너비를 넘지 않는다', () => {
  const lines = wrap('로드 밸런서가 아주긴낱말이라서한줄에들어가지않는경우 keepAliveTimeout', 60, 12);
  assert.ok(lines.every((l) => textWidth(l, 12) <= 60));
  assert.equal(lines.join('').replaceAll(' ', ''), '로드밸런서가아주긴낱말이라서한줄에들어가지않는경우keepAliveTimeout');
});

test('본문에 섞인 태그는 실행되지 않고 글자로 남는다', () => {
  assert.ok(!inline('<img src=x>').includes('<img'));
  assert.ok(!escapeHtml('"a"').includes('"'));
  assert.equal(inline('`a` **b**'), '<code>a</code> <strong>b</strong>');
});
