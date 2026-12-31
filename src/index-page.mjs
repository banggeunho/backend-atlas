import { shell } from './page.mjs';
import { booksOn } from './shelves.mjs';
import { escapeHtml, inline } from './text.mjs';

const ENTRANCES =
  '<ul class="entrances"><li><a href="techniques.html">기법 모음</a><span>겪는 문제에서 기법과 관련 장 찾기</span></li><li><a href="glossary.html">용어 사전</a><span>본문에 나온 용어의 뜻 찾기</span></li></ul>';

// 검색은 스크립트가 있어야 동작하므로 스크립트가 숨김을 푼다.
const SEARCH =
  '<div class="search" role="search" data-search hidden><label for="chapter-search">증상이나 낱말로 장 찾기</label><input id="chapter-search" type="search" autocomplete="off" placeholder="예: 재고, 느려, 멱등"><p data-result aria-live="polite"></p></div>';

const startHint = (shelf) =>
  `<p class="start" data-start>어디부터 볼지 모르겠다면 ‘${inline(shelf.title)}’부터 차례로 읽으세요. 권마다 0장이 그 권의 전체 그림입니다.</p>`;

const chapterWords = (chapter) => (chapter.concepts ?? chapter.terms).map((c) => c.term);

// 개념 정리에는 증상이 없어 주제 이름을 대신 보여 준다.
const chapterHint = (book, chapter) => chapter.symptom ?? book.outline.find((o) => o.slug === chapter.slug)?.topic ?? '';

// 증상은 검색에 걸린 까닭을 보여 줄 때만 드러낸다.
const drawChapter = (book) => (chapter) =>
  `<li value="${chapter.number}" data-chapter data-words="${escapeHtml([book.title, ...chapterWords(chapter)].join(' '))}"><a href="${book.slug}/${chapter.slug}.html">${inline(chapter.title)}</a><span data-symptom hidden>${inline(chapterHint(book, chapter))}</span></li>`;

const drawBook = (book) =>
  `<details class="book" id="${book.slug}" data-book><summary><strong>${inline(book.title)} <small>${book.chapters.length}장</small></strong></summary><ol>${book.chapters.map(drawChapter(book)).join('')}</ol></details>`;

const drawShelf = (shelf, books) =>
  `<section class="shelf" id="shelf-${shelf.id}" data-shelf><h2>${inline(shelf.title)}</h2><p>${inline(shelf.about)}</p>${booksOn(shelf, books).map(drawBook).join('')}</section>`;

export const indexPage = (books, shelves) =>
  shell({
    title: '백엔드와 시스템 아키텍처',
    root: '',
    script: true,
    nav: '<span>책 목록</span>',
    body: `<h1>백엔드와 시스템 아키텍처</h1><p class="lead">실무에서 만나는 증상에서 출발해, 그림으로 원리를 익히는 책입니다.</p>${ENTRANCES}<div data-shelves>${SEARCH}${startHint(shelves[0])}<div class="shelves" data-list>${shelves.map((s) => drawShelf(s, books)).join('')}</div></div>`,
  });
