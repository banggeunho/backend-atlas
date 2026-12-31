import { renderState, statesOf } from './diagrams/index.mjs';
import { createMatcher, entriesFor, linkTerms, termId } from './glossary.mjs';
import { isTheory } from './schema.mjs';
import { escapeHtml, inline } from './text.mjs';

const shell = ({ title, root, nav, body, script }) => `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><link rel="stylesheet" href="${root}assets/style.css"></head>
<body><nav class="top">${nav}</nav><main>${body}</main><footer></footer>${script ? `<script type="module" src="${root}assets/page.mjs"></script>` : ''}</body></html>`;

const picks = (states) =>
  states.length < 2
    ? ''
    : `<div class="picks">${states.map((s, i) => `<button type="button" data-pick="${s.id}" aria-pressed="${i === 0}">${escapeHtml(s.label)}</button>`).join('')}</div>`;

const player = (animation, id = 'anim') => {
  const captions = Object.fromEntries(animation.states.map((s) => [s.id, s.captions.map(inline)]));
  const views = animation.states
    .map((s, i) => `<div data-scenario-view="${s.id}"${i ? ' hidden' : ''}>${renderState(animation, s, id)}</div>`)
    .join('');
  return `<section class="player sheet" data-player data-captions="${escapeHtml(JSON.stringify(captions))}"><div>${views}</div><div>${picks(animation.states)}<p class="position" data-position></p><p class="caption" data-caption aria-live="polite"></p><div class="controls"><button type="button" data-action="prev">이전</button><button type="button" data-action="toggle">재생</button><button type="button" data-action="next">다음</button></div></div></section>`;
};

const question = ({ question: asked, options }, heading = '') =>
  `<section class="predict" data-predict>${heading}<p>${inline(asked)}</p><ul>${options
    .map((o) => `<li data-option${o.correct ? ' data-correct' : ''}><button type="button">${inline(o.text)}</button><p class="why" hidden>${inline(o.why)}</p></li>`)
    .join('')}</ul></section>`;

const predict = (item) => question(item, '<h2>이해했는지 확인하기</h2>');

const situation = ({ story, facts }) =>
  `<h2>상황</h2><div class="prose">${story.map((p) => `<p>${inline(p)}</p>`).join('')}</div><dl class="facts">${facts.map((f) => `<div><dt>${inline(f.label)}</dt><dd>${inline(f.value)}</dd></div>`).join('')}</dl>`;

const concepts = (list) =>
  `<h2>먼저 알아둘 것</h2><dl class="concepts">${list.map((c) => `<div><dt>${inline(c.term)}</dt><dd>${inline(c.is)}</dd><dd class="here">${inline(c.here)}</dd></div>`).join('')}</dl>`;

const figure = ({ kind, answers, note, diagram }, index) => {
  const states = statesOf(diagram);
  const views = states
    .map((s, i) => `<div data-state-view="${s.id}"${i ? ' hidden' : ''}>${renderState(diagram, s, `fig${index}`)}${s.note ? `<p class="state-note">${inline(s.note)}</p>` : ''}</div>`)
    .join('');
  return `<figure class="figure sheet" data-figure><h3>${inline(answers)}</h3><p class="kind">${kind}</p>${picks(states)}${views}<figcaption>${inline(note)}</figcaption></figure>`;
};

const FIT_LABEL = { best: '가장 알맞음', ok: '가능하지만 차선', poor: '맞지 않음' };

const caseView = (options, item, index) =>
  `<div data-state-view="${index}" data-case${index ? ' hidden' : ''}><ul class="conditions">${item.conditions.map((c) => `<li>${inline(c)}</li>`).join('')}</ul><ul class="choices">${options
    .map((o) => {
      const { fit, why } = item.judge[o.id];
      return `<li data-choice="${fit}"><button type="button">${inline(o.label)}</button><p class="why" hidden><strong class="fit-${fit}">${FIT_LABEL[fit]}</strong> ${inline(why)}</p></li>`;
    })
    .join('')}</ul></div>`;

const practice = ({ question, options, cases, rule }) =>
  `<section class="practice sheet" data-figure data-practice><p>${inline(question)}</p>${picks(cases.map((c, i) => ({ id: String(i), label: c.label })))}${cases
    .map((c, i) => caseView(options, c, i))
    .join('')}<p class="rule" data-rule hidden>${inline(rule)}</p></section>`;

const placeMap = (path, place) =>
  path
    ? `<ol class="place" aria-label="이 장에서 다루는 구간">${path.map((p) => `<li${place.includes(p) ? ' aria-current="true"' : ''}>${escapeHtml(p)}</li>`).join('')}</ol>`
    : '';

const fold = (title, body) => `<details><summary>${title}</summary><div class="prose">${body}</div></details>`;

const cells = (line, tag) => line.split('\t').map((c) => `<${tag}>${escapeHtml(c)}</${tag}>`).join('');

// 한글과 숫자는 너비가 달라 탭으로는 열이 어긋난다. 탭으로 나뉜 줄은 표로 그린다.
const isRow = (line) => line.includes('\t');

const groupLines = (lines) =>
  lines.reduce((groups, line) => {
    const last = groups.at(-1);
    if (!line && (!last?.length || isRow(last[0]))) return [...groups, []];
    return last && (!last.length || isRow(last[0]) === isRow(line)) ? [...groups.slice(0, -1), [...last, line]] : [...groups, [line]];
  }, []);

const drawTable = ([head, ...rows]) =>
  `<div class="table"><table class="output"><thead><tr>${cells(head, 'th')}</tr></thead><tbody>${rows.map((r) => `<tr>${cells(r, 'td')}</tr>`).join('')}</tbody></table></div>`;

const drawPlain = (lines) => `<pre><code>${escapeHtml(lines.join('\n').trimEnd())}</code></pre>`;

export const drawOutput = (output) =>
  groupLines(output.split('\n'))
    .filter((group) => group.length)
    .map((group) => (isRow(group[0]) ? drawTable(group) : drawPlain(group)))
    .join('');

const experiment = ({ setup, output, reading }) =>
  `<div class="experiment"><p>${inline(setup)}</p>${drawOutput(output)}<p>${inline(reading)}</p></div>`;

const steps = (list) =>
  `<ol class="steps">${list.map((d) => `<li><strong>${inline(d.symptom)}</strong><span>${inline(d.look)}</span><span>${inline(d.judge)}</span></li>`).join('')}</ol>`;

const myth = ({ wrong, right }) => `<div class="myth"><p class="wrong">${inline(wrong)}</p><p>${inline(right)}</p></div>`;

const code = ({ title, source }) => `<div class="code"><p>${inline(title)}</p><pre><code>${escapeHtml(source)}</code></pre></div>`;

const card = ({ term, summary, body, figure: picture, animation }, id) =>
  `<details class="card"><summary><strong>${inline(term)}</strong><span>${inline(summary)}</span></summary><div>${animation ? player(animation, `card${id}`) : ''}${body.map((p) => `<p>${inline(p)}</p>`).join('')}${picture ? figure(picture, `card${id}`) : ''}</div></details>`;

const heading = (value) => `<h3 class="topic">${inline(value)}</h3>`;

const points = (list) =>
  `<dl class="points">${list.map((p) => `<div><dt>${inline(p.term)}</dt><dd>${inline(p.is)}</dd></div>`).join('')}</dl>`;

const example = ({ title, body }) =>
  `<div class="example"><p class="name"><span>예시</span> ${inline(title)}</p>${body.map((p) => `<p>${inline(p)}</p>`).join('')}</div>`;

const scene = ({ title, image, alt, pairs, note }) =>
  `<figure class="scene sheet"><h3>${inline(title)}</h3><img src="images/${image}" alt="${escapeHtml(alt)}" width="960" height="640" loading="lazy"><dl class="pairs">${pairs
    .map((p) => `<div><dt>${inline(p.seen)}</dt><dd>${inline(p.means)}</dd></div>`)
    .join('')}</dl><figcaption>${inline(note)}</figcaption></figure>`;

const BLOCKS = { heading, points, example, scene, text: (t) => `<p>${inline(t)}</p>`, figure, experiment, steps, myth, card, code, animation: player };

const drawBlock = (block, id) => {
  const [type] = Object.keys(block);
  return BLOCKS[type](block[type], id);
};

const sectionWith = (anchor) => ({ title, blocks }, index) =>
  `<section class="part"${anchor(index)}><h2>${inline(title)}</h2>${blocks.map((b, i) => drawBlock(b, `${index}-${i}`)).join('')}</section>`;

const section = sectionWith(() => '');

const partId = (index) => `part-${index + 1}`;

const wrapUp = (list) => `<div class="wrap"><strong>정리</strong><ul>${list.map((w) => `<li>${inline(w)}</li>`).join('')}</ul></div>`;

// 절마다 번호, 한 줄 정의, 본문, 정리를 같은 자리에 두어 어디까지가 한 주제인지 보이게 한다.
const framedSection = ({ title, group, key, blocks, wrap }, index) =>
  `${group ? `<p class="group-name">${inline(group)}</p>` : ''}<section class="part framed" id="${partId(index)}"><h2><span class="no">${index + 1}</span>${inline(title)}</h2><p class="key">${inline(key)}</p>${blocks
    .map((b, i) => drawBlock(b, `${index}-${i}`))
    .join('')}${wrap ? wrapUp(wrap) : ''}</section>`;

const plainSection = sectionWith((index) => ` id="${partId(index)}"`);

const theorySection = (part, index) => (part.key ? framedSection : plainSection)(part, index);

const chapterLink = (books, path, root) => {
  const book = books.find((b) => path.startsWith(`${b.slug}/`));
  const chapter = book?.chapters.find((c) => path === `${book.slug}/${c.slug}`);
  return chapter ? `<a href="${root}${path}.html">${escapeHtml(book.title)} ${chapter.number}장에서 자세히 보기</a>` : '';
};

const termBox = (entry, { books, here }) =>
  `<div class="term-box" id="${termId(entry)}" popover role="dialog" aria-label="${escapeHtml(entry.term)}"><strong>${inline(entry.term)}</strong><p>${inline(entry.is)}</p><div>${entry.chapter === here ? '' : chapterLink(books, entry.chapter, '../')}<button type="button" popovertarget="${termId(entry)}" popovertargetaction="hide">닫기</button></div></div>`;

const withTerms = (body, { glossary, books, here, shelf = here.split('/')[0] }) => {
  const { html, used } = linkTerms(body, createMatcher(entriesFor(glossary, shelf)));
  return html + used.map((e) => termBox(e, { books, here })).join('');
};

const sources = (list) =>
  `<h2>근거</h2><ul class="sources">${list.map((s) => `<li><a href="${escapeHtml(s.url)}">${inline(s.title)}</a> <small>${inline(s.version)}</small></li>`).join('')}</ul>`;

const theoryLinks = (books, here) => {
  const links = books
    .filter(isTheory)
    .flatMap((b) => b.chapters.filter((c) => c.related.some((r) => r.chapter === here)).map((c) => `<a href="../${b.slug}/${c.slug}.html">${escapeHtml(c.title)}</a>`));
  return links.length ? `<p class="theory-links">이론부터 보려면: ${links.join(', ')}</p>` : '';
};

export const chapterPage = (book, chapter, { glossary = [], books = [book] } = {}) =>
  shell({
    title: `${chapter.title} | ${book.title}`,
    root: '../',
    script: true,
    nav: `<a href="../index.html">책 목록</a><span>${escapeHtml(book.title)} ${chapter.number}장</span>`,
    body: placeMap(book.path, chapter.place) + withTerms([
      `<h1>${inline(chapter.title)}</h1><p class="lead">${inline(chapter.symptom)}</p>`,
      situation(chapter.situation),
      concepts(chapter.concepts),
      theoryLinks(books, `${book.slug}/${chapter.slug}`),
      `<h2>무슨 일이 일어나는지 보기</h2>${player(chapter.animation)}`,
      `<p class="conclusion">${inline(chapter.conclusion)}</p>`,
      chapter.sections.map(section).join(''),
      predict(chapter.predict),
      `<h2>상황에 맞게 고르기</h2>${practice(chapter.practice)}`,
      `<h2>말로 설명하기</h2><p>${inline(chapter.explain.prompt)}</p>${fold('모범 답 보기', `<p>${inline(chapter.explain.answer)}</p>`)}`,
      sources(chapter.sources),
    ].join(''), { glossary, books, here: `${book.slug}/${chapter.slug}` }),
  });

const relatedChapters = (list, books) =>
  `<h2>실제 장애에서 만나기</h2><ul class="related">${list
    .map((r) => {
      const book = books.find((b) => r.chapter.startsWith(`${b.slug}/`));
      const chapter = book.chapters.find((c) => r.chapter === `${book.slug}/${c.slug}`);
      return `<li><a href="../${r.chapter}.html">${inline(chapter.title)}</a><span>${inline(r.why)}</span></li>`;
    })
    .join('')}</ul>`;

const prose = (paragraphs) => `<div class="prose">${paragraphs.map((p) => `<p>${inline(p)}</p>`).join('')}</div>`;

const link = (href, title) => `<a href="${href}">${inline(title)}</a>`;

const toc = (sections) =>
  `<nav class="toc" aria-label="이 장의 목차"><strong>이 장의 목차</strong><ol>${sections
    .map((s, i) => `${s.group ? `<li class="toc-group">${inline(s.group)}</li>` : ''}<li value="${i + 1}">${link(`#${partId(i)}`, s.title)}</li>`)
    .join('')}<li>${link('#summary', '한눈에 정리')}</li></ol></nav>`;

// 아직 쓰지 않은 장은 순서만 보이고 링크를 걸지 않는다.
const outlineItem = (book, { slug, topic, title }, { root, here }) => {
  const written = book.chapters.some((c) => c.slug === slug);
  const name = written && slug !== here ? link(`${root}${book.slug}/${slug}.html`, title) : inline(title);
  const state = slug === here ? ' (지금 읽는 장)' : written ? '' : ' (준비 중)';
  return `<li${slug === here ? ' aria-current="page"' : ''}${written ? '' : ' class="waiting"'}>${name}<small>${inline(topic)}${state}</small></li>`;
};

const outline = (book, place) =>
  `<ol class="outline">${book.outline.map((item) => outlineItem(book, item, place)).join('')}</ol>`;

const nextChapter = (book, page) => {
  const at = book.outline.findIndex((o) => o.slug === page.slug) + 1;
  const item = book.outline[at];
  if (!item) return '';
  const name = `${at + 1}장. ${item.title}`;
  const written = book.chapters.some((c) => c.slug === item.slug);
  return `<section class="next-chapter"><h2>남은 질문</h2><p>${inline(page.next)}</p><p>다음 장: ${written ? link(`${item.slug}.html`, name) : `${inline(name)} (준비 중)`}</p></section>`;
};

const recap = (text) => (text ? `<p class="recap">${inline(text)}</p>` : '');

const termList = (list) =>
  fold('이 장에서 나온 말', `<dl class="concepts">${list.map((t) => `<div><dt>${inline(t.term)}</dt><dd>${inline(t.is)}</dd></div>`).join('')}</dl>`);

const interview = (list) =>
  `<h2>면접에서 묻는다면</h2>${list.map((i) => fold(inline(i.question), i.answer.map((p) => `<p>${inline(p)}</p>`).join(''))).join('')}`;

const readings = (list) =>
  `<h2>더 읽을거리</h2><ul class="related">${list.map((r) => `<li>${link(escapeHtml(r.url), r.title)}<span>${inline(r.why)}</span></li>`).join('')}</ul>`;

export const theoryPage = (book, page, { glossary = [], books = [book] } = {}) =>
  shell({
    title: `${page.title} | ${book.title}`,
    root: '../',
    script: true,
    nav: `<a href="../index.html">책 목록</a><span>${escapeHtml(book.title)} ${page.number}장</span>`,
    body: withTerms([
      `<h1>${inline(page.title)}</h1>${toc(page.sections)}${recap(page.recap)}${prose(page.opening)}`,
      page.sections.map(theorySection).join(''),
      `<h2 id="summary">한눈에 정리</h2>${prose(page.summary)}`,
      termList(page.terms),
      `<h2>이해했는지 확인하기</h2>${page.quiz.map((q) => question(q)).join('')}`,
      interview(page.interview),
      nextChapter(book, page),
      relatedChapters(page.related, books),
      readings(page.readings),
      sources(page.sources),
      `<h2>이 책의 순서</h2>${outline(book, { root: '../', here: page.slug })}`,
    ].join(''), { glossary, books, here: `${book.slug}/${page.slug}`, shelf: book.terms }),
  });

export const drawPage = (book, page, options) => (isTheory(book) ? theoryPage : chapterPage)(book, page, options);

const byName = (a, b) => a.term.localeCompare(b.term, 'ko');

export const glossaryPage = (glossary, books) =>
  shell({
    title: '용어 사전',
    root: '',
    nav: '<a href="index.html">책 목록</a><span>용어 사전</span>',
    body: `<h1>용어 사전</h1><p class="lead">본문에서 점선으로 표시한 용어를 모았습니다.</p><dl class="concepts glossary">${[...glossary]
      .sort(byName)
      .map((e) => `<div id="${termId(e)}"><dt>${inline(e.term)}</dt><dd>${inline(e.is)}</dd><dd class="here">${chapterLink(books, e.chapter, '')}</dd></div>`)
      .join('')}</dl>`,
  });

const shelf = (books) =>
  `<ul class="books">${books
    .map((b) => `<li class="sheet"><h3>${inline(b.title)}</h3><ol>${b.chapters.map((c) => `<li value="${c.number}"><a href="${b.slug}/${c.slug}.html">${inline(c.title)}</a></li>`).join('')}</ol></li>`)
    .join('')}</ul>`;

const theoryBook = (book) => `<li class="sheet"><h3>${inline(book.title)}</h3>${outline(book, { root: '' })}</li>`;

const theoryShelf = (books) =>
  books.length
    ? `<h2>개념 정리</h2><p>장애 상황 없이 이론을 차례로 설명합니다. 앞 장이 다음 장의 바탕이 되므로 1장부터 읽으세요.</p><ul class="books">${books.map(theoryBook).join('')}</ul>`
    : '';

export const indexPage = (books) =>
  shell({
    title: '백엔드와 시스템 아키텍처',
    root: '',
    nav: '<span>책 목록</span>',
    body: `<h1>백엔드와 시스템 아키텍처</h1><p class="lead">실무에서 만나는 증상에서 출발해, 그림으로 원리를 익히는 책입니다.</p><p><a href="glossary.html">용어 사전</a></p>${shelf(books.filter((b) => !isTheory(b)))}${theoryShelf(books.filter(isTheory))}`,
  });
