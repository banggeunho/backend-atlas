import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fingerprint, stampAssets } from '../src/assets.mjs';

test('디자인 파일의 내용이 바뀌면 지문도 바뀐다', () => {
  assert.equal(fingerprint(['가', '나']), fingerprint(['가', '나']));
  assert.notEqual(fingerprint(['가', '나']), fingerprint(['가', '다']));
});

test('디자인, 스크립트, 삽화의 주소에만 지문을 붙인다', () => {
  const html = '<link href="../assets/style.css"><script src="../assets/page.mjs"></script><img src="images/a.webp"><a href="01-process.html">';
  assert.equal(stampAssets(html, 'abc'), '<link href="../assets/style.css?v=abc"><script src="../assets/page.mjs?v=abc"></script><img src="images/a.webp?v=abc"><a href="01-process.html">');
});
