import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBlank } from '../src/client/technique-search.mjs';
import { readBooks, readShelves } from '../src/content.mjs';
import { indexPage } from '../src/index-page.mjs';
import { chapterPage } from '../src/page.mjs';

const books = readBooks('content');
const shelves = readShelves('content');
const html = indexPage(books, shelves);
const all = (pattern) => [...html.matchAll(pattern)].map(([, found]) => found);

test('묶음은 적은 차례로, 묶음 안의 권은 order의 차례로 놓인다', () => {
  assert.deepEqual(all(/id="shelf-([^"]+)"/g), shelves.map((s) => s.id));
  assert.deepEqual(all(/<details class="book" id="([^"]+)"/g), shelves.flatMap((s) => books.filter((b) => b.shelf === s.id).map((b) => b.slug)));
});

test('스크립트가 없어도 모든 장으로 갈 수 있고, 검색 칸과 증상만 숨는다', () => {
  assert.deepEqual(all(/<li value[^>]*><a href="([^"]+)"/g).sort(), books.flatMap((b) => b.chapters.map((c) => `${b.slug}/${c.slug}.html`)).sort());
  assert.doesNotMatch(html, /<(section|details|li|a)[^>]* hidden/);
  assert.match(html, /data-search hidden/);
  assert.equal(all(/(<span data-symptom hidden>)/g).length, books.flatMap((b) => b.chapters).length);
});

test('권을 가리키는 주소가 다른 id와 겹치지 않는다', () => {
  const ids = all(/ id="([^"]+)"/g);
  assert.equal(new Set(ids).size, ids.length);
});

test('첫 화면에서 기법 모음으로, 장에서 읽던 권으로 이어진다', () => {
  assert.match(html, /<a href="techniques\.html">기법 모음<\/a>/);
  assert.match(chapterPage(books[0], books[0].chapters[0]), new RegExp(`<a href="\\.\\./index\\.html#${books[0].slug}">책 목록</a>`));
});

test('덜 만든 글자만 있으면 아직 찾지 않은 것으로 본다', () => {
  for (const query of ['', '  ', 'ㅈ']) assert.ok(isBlank(query), query);
  assert.ok(!isBlank('재ㄱ'));
});
