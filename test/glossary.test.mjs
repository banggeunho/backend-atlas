import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkGlossary, createMatcher, entriesFor, linkTerms } from '../src/glossary.mjs';
import { chapterPage, glossaryPage } from '../src/page.mjs';
import { readBooks } from '../src/content.mjs';

const entry = (term, aliases = [term]) => ({ term, aliases, is: '뜻입니다.', chapter: 'linux/00-overview' });
const link = (html, ...entries) => linkTerms(html, createMatcher(entries)).html;
const count = (html) => html.match(/data-term/g)?.length ?? 0;

test('조사가 붙은 용어도 잇고, 다른 낱말의 일부는 잇지 않는다', () => {
  assert.match(link('<p>캐시를 비운다</p>', entry('캐시')), /<a [^>]*>캐시<\/a>를 비운다/);
  assert.equal(count(link('<p>캐시백과 새캐시</p>', entry('캐시'))), 0);
  assert.equal(count(link('<p>TTLS</p>', entry('TTL'))), 0);
});

test('겹치는 용어는 긴 쪽을 잇는다', () => {
  assert.match(link('<p>페이지 캐시에 남는다</p>', entry('캐시'), entry('페이지 캐시')), />페이지 캐시<\/a>에/);
});

test('절마다 처음 나온 용어만 잇고, 접힌 카드 안은 따로 센다', () => {
  const html = '<h2>가</h2><details><p>캐시</p></details><p>캐시 캐시</p><h2>나</h2><p>캐시</p>';
  assert.equal(count(link(html, entry('캐시'))), 3);
});

test('제목, 버튼, 도식, 코드 상자 안은 잇지 않는다', () => {
  const html = '<h2>캐시</h2><button>캐시</button><svg><text>캐시</text></svg><pre><code>캐시</code></pre>';
  assert.equal(count(link(html, entry('캐시'))), 0);
});

test('본문에 코드로 적은 용어는 통째로 같을 때만 잇는다', () => {
  assert.match(link('<p><code>fsync</code></p>', entry('fsync')), /<a [^>]*><code>fsync<\/code><\/a>/);
  assert.equal(count(link('<p><code>os.fsync(fd)</code></p>', entry('fsync'))), 0);
});

test('사전이 비어 있으면 본문을 바꾸지 않는다', () => {
  assert.equal(link('<p>캐시</p>'), '<p>캐시</p>');
});

test('겹치는 표기와 없는 장을 찾아낸다', () => {
  const books = [{ slug: 'linux', chapters: [{ slug: '00-overview' }] }];
  assert.deepEqual(checkGlossary([entry('캐시')], books), []);
  const problems = checkGlossary([entry('캐시'), { ...entry('cache', ['캐시']), chapter: 'linux/99' }], books);
  assert.equal(problems.length, 2);
});

test('권마다 뜻이 다른 표기는 정한 권에서만 쓰고, 권이 겹치지 않으면 같은 표기를 허용한다', () => {
  const books = ['linux', 'network'].map((slug) => ({ slug, chapters: [{ slug: '00-overview' }] }));
  const memory = { ...entry('메모리 스트림', ['스트림']), only: ['linux'] };
  const http = { ...entry('HTTP/2 스트림', ['스트림']), only: ['network'] };
  assert.deepEqual(entriesFor([memory, http], 'network'), [http]);
  assert.deepEqual(checkGlossary([memory, http], books), []);
  assert.equal(checkGlossary([{ ...memory, only: ['없는권'] }], books).length, 1);
});

test('이어진 용어마다 뜻 상자와 사전 항목이 있다', () => {
  const books = readBooks('content');
  const book = books.find((b) => b.slug === 'linux');
  const glossary = [entry('커널')];
  const html = chapterPage(book, book.chapters[0], { glossary, books });
  const ids = new Set([...html.matchAll(/data-term="([^"]+)"/g)].map((m) => m[1]));
  assert.equal(ids.size, 1);
  ids.forEach((id) => {
    assert.ok(html.includes(`id="${id}" popover`));
    assert.ok(glossaryPage(glossary, books).includes(`id="${id}"`));
  });
});
