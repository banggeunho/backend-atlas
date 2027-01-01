import { findChapter, withTerms } from './page.mjs';
import { shell } from './site.mjs';
import { escapeHtml, inline } from './text.mjs';

const drawPlace = (place, books) => {
  if (place.upcoming) return `<li><cite>${escapeHtml(place.upcoming)}</cite> <small>(준비 중)</small></li>`;
  const { book, chapter } = findChapter(books, place.chapter);
  return `<li><a href="${place.chapter}.html">${escapeHtml(book.title)} ${chapter.number}장: ${inline(chapter.title)}</a></li>`;
};

const drawRelated = (ids, names) => ids.map((id) => `<a href="#${id}">${inline(names.get(id))}</a>`).join(', ');

const searchText = ({ name, original, when, keywords }) => escapeHtml([name, original, when, ...keywords].join(' '));

const drawTechnique = (technique, { books, names }) => {
  const rows = [
    ['원리', inline(technique.how)],
    ['조심할 때', inline(technique.caution)],
    ['관련 장', `<ul>${technique.chapters.map((c) => drawPlace(c, books)).join('')}</ul>`],
    ['함께 쓰는 기법', drawRelated(technique.related, names)],
  ];
  return `<details class="card" id="${technique.id}" data-technique="${searchText(technique)}"><summary><strong>${inline(technique.name)} <small>${escapeHtml(technique.original)}</small></strong><span>${inline(technique.when)}</span></summary><div><dl class="technique">${rows
    .map(([title, body]) => `<div><dt>${title}</dt><dd>${body}</dd></div>`)
    .join('')}</dl></div></details>`;
};

const drawGroup = (group, techniques, context) =>
  `<section class="techniques" id="${group.id}" data-group><h2>${inline(group.title)}</h2><p>${inline(group.when)}</p>${techniques
    .filter((t) => t.group === group.id)
    .map((t) => drawTechnique(t, context))
    .join('')}</section>`;

// 검색은 스크립트가 있어야 동작하므로 스크립트가 숨김을 푼다.
const SEARCH =
  '<div class="search" role="search" data-search hidden><label for="technique-search">이름이나 증상으로 찾기</label><input id="technique-search" type="search" autocomplete="off" placeholder="예: 재시도, keyset, 느려"><p data-result aria-live="polite"></p></div>';

export const techniquesPage = ({ groups, techniques }, { glossary = [], books }) => {
  const names = new Map(techniques.map((t) => [t.id, t.name]));
  const jump = `<ul class="jump">${groups.map((g) => `<li><a href="#${g.id}">${inline(g.title)}</a></li>`).join('')}</ul>`;
  const list = groups.map((g) => drawGroup(g, techniques, { books, names })).join('');
  return shell({
    title: '기법 모음',
    path: 'techniques.html',
    current: 'techniques.html',
    description: '겪는 문제에서 기법의 이름과 관련 장을 찾습니다.',
    body: `<h1>기법 모음</h1><p class="lead">겪는 문제에서 기법의 이름과 관련 장을 찾습니다. 기법을 누르면 원리와 조심할 점이 펼쳐집니다.</p><div data-techniques>${jump}${SEARCH}${withTerms(list, { glossary, books, here: '', root: '' })}</div>`,
  });
};
