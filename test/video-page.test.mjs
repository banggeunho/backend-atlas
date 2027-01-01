import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBooks, readShelves, readVideos } from '../src/content.mjs';
import { chapterPage } from '../src/page.mjs';
import { videoPage, videosPage } from '../src/video-page.mjs';
import { videosOf } from '../src/videos.mjs';

const books = readBooks('content');
const videos = readVideos('videos');
const sample = videos.find((v) => v.id === 'toll-gate');
const all = (page, pattern) => [...page.matchAll(pattern)].map(([, found]) => found);

test('영상 목록에서 모든 영상으로 한 번씩 이어진다', () => {
  const html = videosPage(videos, { books, shelves: readShelves('content') });
  assert.deepEqual(all(html, /<a class="video-card" href="videos\/([^"]+)\.html"/g).sort(), videos.map((v) => v.id).sort());
});

test('영상 화면은 영상, 대본, 관련 장과 공유 그림을 담는다', () => {
  const html = videoPage(sample, { videos, books });
  assert.match(html, /src="\.\.\/videos\/toll-gate\.mp4"/);
  assert.match(html, /href="\.\.\/kafka\/10-poison-messages\.html"/);
  assert.match(html, /og:image" content="https:\/\/banggeunho\.github\.io\/backend-atlas\/videos\/thumbs\/toll-gate\.webp"/);
  assert.equal(all(html, /data-seek="([^"]+)"/g).length, sample.scenes.length);
});

test('장에는 긴 영상을 싣고 짧은 영상은 링크로 둔다', () => {
  const book = books.find((b) => b.slug === 'kafka');
  const chapter = book.chapters.find((c) => c.slug === '10-poison-messages');
  const [long, short] = videosOf(videos, sample.chapter);
  const html = chapterPage(book, chapter, { books, videos });
  assert.deepEqual(all(html, /<video[^>]* data-video="([^"]+)"/g), [long.id]);
  assert.match(html, new RegExp(`더 짧은 영상: <a href="\\.\\./videos/${short.id}\\.html"`));
});

test('영상이 없는 장에는 영상 자리가 없다', () => {
  assert.doesNotMatch(chapterPage(books[0], books[0].chapters[0], { books, videos: [] }), /<video|chapter-video/);
});
