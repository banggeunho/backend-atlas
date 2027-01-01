import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bookPage } from '../src/book-page.mjs';
import { readBooks, readShelves, readVideos } from '../src/content.mjs';
import { indexPage } from '../src/index-page.mjs';
import { chapterPage } from '../src/page.mjs';

const books = readBooks('content');
const shelves = readShelves('content');
const videos = readVideos('videos');
const html = indexPage(books, shelves, videos);
const all = (page, pattern) => [...page.matchAll(pattern)].map(([, found]) => found);

test('묶음은 적은 차례로, 묶음 안의 책은 order의 차례로 놓인다', () => {
  assert.deepEqual(all(html, /id="shelf-([^"]+)"/g), shelves.map((s) => s.id));
  assert.deepEqual(all(html, /<a class="cover[^"]*" id="([^"]+)"/g), shelves.flatMap((s) => books.filter((b) => b.shelf === s.id).map((b) => b.slug)));
});

test('스크립트가 없어도 첫 화면에서 책으로, 책에서 모든 장으로 갈 수 있다', () => {
  assert.deepEqual(all(html, /<a class="cover[^>]* href="([^"]+)"/g).sort(), books.map((b) => `${b.slug}/index.html`).sort());
  for (const book of books) {
    const page = bookPage(book, { videos, shelf: shelves.find((s) => s.id === book.shelf) });
    assert.deepEqual(all(page, /<li value="\d+"><a href="([^"]+)"/g), book.chapters.map((c) => `${c.slug}.html`));
  }
});

test('책을 가리키던 예전 주소가 그대로 쓰이고 id가 겹치지 않는다', () => {
  const ids = all(html, / id="([^"]+)"/g);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(books.every((b) => ids.includes(b.slug)));
});

test('모든 화면의 메뉴가 네 곳으로 이어지고, 장에서는 읽던 책으로 돌아간다', () => {
  assert.deepEqual(all(html.match(/<nav aria-label="주요 메뉴">.*?<\/nav>/s)[0], /href="([^"]+)"/g), ['index.html', 'videos.html', 'techniques.html', 'glossary.html']);
  const chapter = chapterPage(books[0], books[0].chapters[1], { books });
  assert.match(chapter, /<p class="crumb[^>]*><a href="index\.html">/);
  assert.match(chapter, /<a href="\.\.\/videos\.html">영상<\/a>/);
});

test('장의 끝에서 앞 장과 다음 장으로 이어진다', () => {
  const pager = (at) => all(chapterPage(books[0], books[0].chapters[at], { books }).match(/<nav class="pager".*?<\/nav>/s)[0], /href="([^"]+)"/g);
  const slugs = books[0].chapters.map((c) => `${c.slug}.html`);
  assert.deepEqual(pager(0), [slugs[1]]);
  assert.deepEqual(pager(1), [slugs[0], slugs[2]]);
  assert.deepEqual(pager(slugs.length - 1), [slugs.at(-2)]);
});
