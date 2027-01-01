import { glyph } from './glyphs.mjs';
import { findChapter } from './page.mjs';
import { booksOn } from './shelves.mjs';
import { shell } from './site.mjs';
import { escapeHtml, inline } from './text.mjs';
import { thumb, videoPlayer } from './video-player.mjs';
import { clock, inBookOrder } from './videos.mjs';

export const videoCard = (video, { books, root = '' }) => {
  const { book, chapter } = findChapter(books, video.chapter);
  return `<a class="video-card" href="${root}videos/${video.id}.html" data-video-card="${video.id}"><span class="pic"><img src="${thumb(video, root)}" alt="" width="960" height="540" loading="lazy"><time>${clock(video.seconds)}</time></span><strong>${escapeHtml(video.title)}</strong><small>${inline(book.title)} ${chapter.number}장</small></a>`;
};

const scene = ({ at, lines }) =>
  `<li><button type="button" data-seek="${at}" aria-label="${clock(at)}부터 보기">${clock(at)}</button><div>${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}</div></li>`;

const neighbours = (video, ordered, context) => {
  const at = ordered.findIndex((v) => v.id === video.id);
  const next = ordered.slice(at + 1, at + 5);
  return next.length ? `<h2>이어서 볼 영상</h2><div class="video-grid">${next.map((v) => videoCard(v, context)).join('')}</div>` : '';
};

export const videoPage = (video, { videos, books }) => {
  const { book, chapter } = findChapter(books, video.chapter);
  return shell({
    title: `${video.title} | 영상`,
    root: '../',
    path: `videos/${video.id}.html`,
    image: `videos/thumbs/${video.id}.webp`,
    current: 'videos.html',
    description: video.scenes[0].lines[0],
    body: `<article class="watch" data-page="${escapeHtml(video.title)}">${videoPlayer(video, '../')}<h1>${escapeHtml(video.title)}</h1><a class="to-chapter r-${book.shelf}" href="../${video.chapter}.html">${glyph(book.slug)}<span><small>${inline(book.title)} ${chapter.number}장에서 글과 그림으로 읽기</small><strong>${inline(chapter.title)}</strong></span></a><details class="script" open><summary>대본</summary><ol>${video.scenes.map(scene).join('')}</ol></details></article>${neighbours(video, inBookOrder(videos, books), { books, root: '../' })}`,
  });
};

const bookSection = (book, videos, books) =>
  `<section class="by-book" data-group><h3>${glyph(book.slug)}<a href="${book.slug}/index.html">${inline(book.title)}</a></h3><div class="video-grid">${videos.map((v) => `<div data-item data-words="${escapeHtml([book.title, ...v.figures.map((f) => f.label)].join(' '))}">${videoCard(v, { books })}</div>`).join('')}</div></section>`;

const shelfSection = (shelf, { videos, books }) => {
  const sections = booksOn(shelf, books)
    .map((book) => [book, inBookOrder(videos, [book])])
    .filter(([, own]) => own.length);
  return sections.length
    ? `<section class="by-shelf r-${shelf.id}" id="${shelf.id}" data-group><h2>${inline(shelf.title)}</h2>${sections.map(([book, own]) => bookSection(book, own, books)).join('')}</section>`
    : '';
};

const shelfHasVideo = (shelf, { videos, books }) => booksOn(shelf, books).some((b) => inBookOrder(videos, [b]).length);

const hours = (videos) => Math.round(videos.reduce((sum, v) => sum + v.seconds, 0) / 3600);

// 검색은 스크립트가 있어야 동작하므로 스크립트가 숨김을 푼다.
const SEARCH =
  '<div class="search" role="search" data-search hidden><label for="video-search">제목이나 책 이름으로 좁히기</label><input id="video-search" type="search" autocomplete="off" placeholder="예: 재고, Redis, 배포"><p data-result aria-live="polite"></p></div>';

export const videosPage = (videos, { books, shelves }) => {
  const context = { videos, books };
  const jump = shelves
    .filter((s) => shelfHasVideo(s, context))
    .map((s) => `<li><a class="r-${s.id}" href="#${s.id}">${inline(s.title)}</a></li>`)
    .join('');
  return shell({
    title: '영상',
    path: 'videos.html',
    image: `videos/thumbs/${videos[0].id}.webp`,
    current: 'videos.html',
    description: `실제로 겪는 문제를 짧게 설명하는 영상 ${videos.length}편입니다.`,
    body: `<h1>영상 ${videos.length}편</h1><p class="lead">한 편이 문제 하나를 다룹니다. 모두 ${hours(videos)}시간이고, 영상마다 글로 읽는 장이 이어집니다.</p><div data-videos><ul class="regions">${jump}</ul>${SEARCH}${shelves.map((s) => shelfSection(s, context)).join('')}</div>`,
  });
};
