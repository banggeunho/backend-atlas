import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brokenLinks } from '../src/site-links.mjs';

const files = new Set(['index.html', 'kafka/01.html', 'assets/style.css']);

test('있는 파일과 자리, 바깥 주소에는 지적이 없다', () => {
  const pages = {
    'index.html': '<a id="kafka" href="kafka/01.html#part-1">장</a><a href="https://example.com/none">밖</a>',
    'kafka/01.html': '<link href="../assets/style.css?v=1"><h2 id="part-1"></h2><a href="#part-1">절</a><a href="../index.html#kafka">책</a>',
  };
  assert.deepEqual(brokenLinks(pages, files), []);
});

test('없는 파일과 없는 자리를 찾는다', () => {
  const pages = { 'kafka/01.html': '<video src="../videos/a.mp4"></video><a href="#none">절</a>' };
  assert.deepEqual(brokenLinks(pages, files), ['kafka/01.html: 없는 곳 ../videos/a.mp4', 'kafka/01.html: 없는 곳 #none']);
});
