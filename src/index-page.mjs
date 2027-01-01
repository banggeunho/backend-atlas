import { cover } from './book-page.mjs';
import { glyph } from './glyphs.mjs';
import { findChapter } from './page.mjs';
import { booksOn } from './shelves.mjs';
import { shell } from './site.mjs';
import { inline } from './text.mjs';
import { videoCard } from './video-page.mjs';

const total = (books) => books.reduce((sum, b) => sum + b.chapters.length, 0);

const hero = (books, videos) =>
  `<section class="hero"><h1>지금 겪는 증상에서<br>시작하세요</h1><p class="lead">책 ${books.length}권 ${total(books)}장과 영상 ${videos.length}편이 실제로 일어나는 문제에서 출발해 원리까지 설명합니다.</p><button type="button" class="find-wide" data-find hidden>증상이나 낱말로 찾기</button><div data-resume hidden></div></section>`;

const symptom = (shelf, books) => {
  const { book, chapter } = findChapter(books, shelf.symptom);
  return `<li><a class="r-${shelf.id}" href="${shelf.symptom}.html"><span>${inline(chapter.symptom)}</span><small>${glyph(book.slug)}${inline(book.title)} ${chapter.number}장</small></a></li>`;
};

const drawShelf = (shelf, books) =>
  `<section class="shelf" id="shelf-${shelf.id}"><div><h3>${inline(shelf.title)}</h3><p>${inline(shelf.about)}</p></div><div class="covers">${booksOn(shelf, books).map(cover).join('')}</div></section>`;

const picked = (shelves, key) => shelves.filter((s) => s[key]);

export const indexPage = (books, shelves, videos = []) => {
  const videoOf = (shelf) => videos.find((v) => v.id === shelf.video);
  return shell({
    title: '백엔드와 시스템 아키텍처 | 백엔드 아틀라스',
    path: '',
    image: `videos/thumbs/${videos[0]?.id}.webp`,
    current: 'index.html',
    body: `${hero(books, videos)}<h2>이런 일이 있었나요?</h2><ul class="symptoms">${picked(shelves, 'symptom').map((s) => symptom(s, books)).join('')}</ul><h2>영상으로 먼저 보기</h2><div class="video-grid">${picked(shelves, 'video').map((s) => videoCard(videoOf(s), { books })).join('')}<a class="all-videos" href="videos.html">영상 ${videos.length}편<br>모두 보기</a></div><h2 id="books">책 ${books.length}권</h2><p class="start">어디부터 볼지 모르겠다면 ‘${inline(shelves[0].title)}’부터 차례로 읽으세요.</p>${shelves.map((s) => drawShelf(s, books)).join('')}`,
  });
};
