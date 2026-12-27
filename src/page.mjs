import { renderState, statesOf } from './diagrams/index.mjs';
import { createMatcher, entriesFor, linkTerms, termId } from './glossary.mjs';
import { escapeHtml, inline } from './text.mjs';

export const shell = ({ title, root, nav, body, script }) => `<!doctype html>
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

const predict = ({ question, options }) =>
  `<section class="predict" data-predict><h2>이해했는지 확인하기</h2><p>${inline(question)}</p><ul>${options
    .map((o) => `<li data-option${o.correct ? ' data-correct' : ''}><button type="button">${inline(o.text)}</button><p class="why" hidden>${inline(o.why)}</p></li>`)
    .join('')}</ul></section>`;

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

const BLOCKS = { text: (t) => `<p>${inline(t)}</p>`, figure, experiment, steps, myth, card, code };

const drawBlock = (block, id) => {
  const [type] = Object.keys(block);
  return BLOCKS[type](block[type], id);
};

const section = ({ title, blocks }, index) =>
  `<section class="part"><h2>${inline(title)}</h2>${blocks.map((b, i) => drawBlock(b, `${index}-${i}`)).join('')}</section>`;

export const findChapter = (books, path) => {
  const book = books.find((b) => path.startsWith(`${b.slug}/`));
  return { book, chapter: book?.chapters.find((c) => path === `${book.slug}/${c.slug}`) };
};

const chapterLink = (books, path, root) => {
  const { book, chapter } = findChapter(books, path);
  return chapter ? `<a href="${root}${path}.html">${escapeHtml(book.title)} ${chapter.number}장에서 자세히 보기</a>` : '';
};

const termBox = (entry, { books, here, root }) =>
  `<div class="term-box" id="${termId(entry)}" popover role="dialog" aria-label="${escapeHtml(entry.term)}"><strong>${inline(entry.term)}</strong><p>${inline(entry.is)}</p><div>${entry.chapter === here ? '' : chapterLink(books, entry.chapter, root)}<button type="button" popovertarget="${termId(entry)}" popovertargetaction="hide">닫기</button></div></div>`;

export const withTerms = (body, { glossary, books, here, root = '../' }) => {
  const { html, used } = linkTerms(body, createMatcher(entriesFor(glossary, here.split('/')[0])), root);
  return html + used.map((e) => termBox(e, { books, here, root })).join('');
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
      `<h2>무슨 일이 일어나는지 보기</h2>${player(chapter.animation)}`,
      `<p class="conclusion">${inline(chapter.conclusion)}</p>`,
      chapter.sections.map(section).join(''),
      predict(chapter.predict),
      `<h2>상황에 맞게 고르기</h2>${practice(chapter.practice)}`,
      `<h2>말로 설명하기</h2><p>${inline(chapter.explain.prompt)}</p>${fold('모범 답 보기', `<p>${inline(chapter.explain.answer)}</p>`)}`,
      `<h2>근거</h2><ul class="sources">${chapter.sources.map((s) => `<li><a href="${escapeHtml(s.url)}">${inline(s.title)}</a> <small>${inline(s.version)}</small></li>`).join('')}</ul>`,
    ].join(''), { glossary, books, here: `${book.slug}/${chapter.slug}` }),
  });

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

export const indexPage = (books) =>
  shell({
    title: '백엔드와 시스템 아키텍처',
    root: '',
    nav: '<span>책 목록</span>',
    body: `<h1>백엔드와 시스템 아키텍처</h1><p class="lead">실무에서 만나는 증상에서 출발해, 그림으로 원리를 익히는 책입니다.</p><ul class="entrances"><li><a href="techniques.html">기법 모음</a><span>겪는 문제에서 기법과 관련 장 찾기</span></li><li><a href="glossary.html">용어 사전</a><span>본문에 나온 용어의 뜻 찾기</span></li></ul><ul class="books">${books
      .map((b) => `<li class="sheet"><h3>${inline(b.title)}</h3><ol>${b.chapters.map((c) => `<li value="${c.number}"><a href="${b.slug}/${c.slug}.html">${inline(c.title)}</a></li>`).join('')}</ol></li>`)
      .join('')}</ul>`,
  });
