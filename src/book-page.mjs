import { glyph } from './glyphs.mjs';
import { isTheory } from './schema.mjs';
import { chapterHint } from './search-index.mjs';
import { shell } from './site.mjs';
import { escapeHtml, inline, plain } from './text.mjs';
import { clock, videosOf } from './videos.mjs';

// 책 표지. 첫 화면에서 책을 고르는 자리와 책의 첫 장에 같은 모양을 쓴다.
export const cover = (book) =>
  `<a class="cover r-${book.shelf}" id="${book.slug}" href="${book.slug}/index.html" data-book="${book.slug}" data-total="${book.chapters.length}">${glyph(book.slug)}<strong>${inline(book.title)}</strong><span data-count>${book.chapters.length}장</span></a>`;

const picture = (video) =>
  video ? `<span class="pic"><img src="../videos/thumbs/${video.id}.webp" alt="" width="960" height="540" loading="lazy"><time>영상 ${clock(video.seconds)}</time></span>` : '';

const row = (book, videos) => (chapter) => {
  const [video] = videosOf(videos, `${book.slug}/${chapter.slug}`);
  return `<li value="${chapter.number}"><a href="${chapter.slug}.html" data-chapter="${book.slug}/${chapter.slug}"><span class="no">${chapter.number}</span><span class="what"><strong>${inline(chapter.title)}</strong><span>${inline(chapterHint(book, chapter))}</span></span>${picture(video)}</a></li>`;
};

const waiting = (book) => (book.outline ?? []).filter((o) => !book.chapters.some((c) => c.slug === o.slug));

const planned = (book) => {
  const list = waiting(book);
  return list.length ? `<h2>준비 중인 장</h2><ul class="planned">${list.map((o) => `<li>${inline(o.title)}</li>`).join('')}</ul>` : '';
};

const about = (book) => (isTheory(book) ? '1장부터 차례로 읽으면 됩니다.' : '0장이 이 책의 전체 그림입니다. 겪는 증상과 비슷한 장부터 읽어도 됩니다.');

export const bookPage = (book, { videos, shelf }) =>
  shell({
    title: plain(book.title),
    root: '../',
    path: `${book.slug}/index.html`,
    current: 'index.html',
    description: `${plain(book.title)} ${book.chapters.length}장의 차례입니다.`,
    wide: `<div class="book-head r-${book.shelf}"><div>${glyph(book.slug)}<div><p><a href="../index.html#shelf-${shelf.id}">${inline(shelf.title)}</a></p><h1>${inline(book.title)}</h1><p data-book="${book.slug}" data-total="${book.chapters.length}"><span data-count>${book.chapters.length}장</span></p></div></div></div>`,
    body: `<p class="lead book-about">${about(book)}</p><ol class="chapters">${book.chapters.map(row(book, videos)).join('')}</ol>${planned(book)}`,
  });
