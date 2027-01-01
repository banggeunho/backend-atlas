import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchIndex } from '../src/search-index.mjs';
import { readBooks } from '../src/content.mjs';
import { bookPage } from '../src/book-page.mjs';
import { indexPage } from '../src/index-page.mjs';
import { drawOutput, drawPage } from '../src/page.mjs';
import { blocksOf, isTheory } from '../src/schema.mjs';
import { outline, theory } from './theory-sample.mjs';

const books = readBooks('content');
const drawAll = (list) => list.flatMap((b) => b.chapters.map((c) => ({ chapter: c, html: drawPage(b, c, { books }) })));
const pages = drawAll(books);
const chapters = drawAll(books.filter((b) => !isTheory(b)));

const animationsOf = (page) => [...(page.animation ? [page.animation] : []), ...blocksOf(page, 'animation')];

const stepsOf = (state) => {
  if (state.steps) return state.steps.map((_, i) => i + 1);
  return (state.events ?? [...Object.values(state.edges ?? {}), ...Object.values(state.nodes ?? {})]).map((e) => e.step);
};

test('모든 장의 애니메이션 단계에는 설명과 움직임이 함께 있다', () => {
  for (const { chapter } of pages) {
    for (const state of animationsOf(chapter).flatMap((a) => a.states)) {
      const steps = new Set(stepsOf(state));
      state.captions.forEach((_, i) => assert.ok(steps.has(i + 1), `${chapter.slug} ${state.id} ${i + 1}단계`));
    }
  }
});

test('그림 좌표가 계산되지 않은 채로 나가지 않는다', () => {
  for (const { chapter, html } of pages) {
    const drawings = html.match(/<svg.*?<\/svg>/gs);
    assert.ok(drawings.every((svg) => !/NaN|undefined/.test(svg)), chapter.slug);
  }
});

test('상황과 개념을 먼저 설명한 뒤에 문제를 낸다', () => {
  for (const { chapter, html } of chapters) {
    const order = ['<h2>상황</h2>', '<h2>먼저 알아둘 것</h2>', 'data-player', 'class="conclusion"', 'data-predict', 'data-practice'].map((m) => html.indexOf(m));
    assert.ok(order.every((at, i) => at > (order[i - 1] ?? -1)), chapter.slug);
  }
});

test('실험 출력의 열 수는 모든 줄이 같다', () => {
  for (const { chapter, html } of chapters) {
    const table = html.match(/<table class="output">.*?<\/table>/s)?.[0] ?? '';
    const widths = new Set(table.split('<tr>').slice(1).map((r) => r.match(/<t[hd]>/g).length));
    assert.equal(widths.size, 1, chapter.slug);
  }
});

test('실험 출력은 표와 글을 원래 순서대로 보여 준다', () => {
  const html = drawOutput('조건\n이름\t값\n가\t1\n마지막 줄');
  const order = ['조건', '<table', '마지막 줄'].map((m) => html.indexOf(m));
  assert.ok(order.every((at, i) => at > (order[i - 1] ?? -1)));
});

test('빈 줄로 나눈 실험 출력은 표를 따로 그린다', () => {
  const html = drawOutput('설정 A\t값\n가\t1\n\n\n설정 B\t값\n가\t2\n');
  assert.equal(html.match(/<table/g).length, 2);
  assert.equal(html.match(/<thead/g).length, 2);
});

test('글로 된 실험 출력은 빈 줄이 있어도 한 상자에 담는다', () => {
  assert.equal(drawOutput('첫 결과\n\n둘째 결과\n'), '<pre><code>첫 결과\n\n둘째 결과</code></pre>');
});

test('본문에 실험을 따라 하는 명령이나 실습 폴더가 나오지 않는다', () => {
  for (const { chapter, html } of pages) {
    const body = html.split('<h2>근거</h2>')[0];
    assert.ok(!/labs\/|docker compose run|cd labs/.test(body), chapter.slug);
  }
});

const theoryBook = (chapter) => ({
  slug: 'theory-os',
  title: '운영체제 개념',
  kind: 'theory',
  outline,
  chapters: [{ ...theory(), slug: '01-sample', related: [{ chapter, why: '여기서 만납니다.' }] }],
});

test('개념 정리와 장은 서로를 가리킨다', () => {
  const linux = books.find((b) => b.slug === 'linux');
  const chapter = linux.chapters[1];
  const shelf = theoryBook(`linux/${chapter.slug}`);
  const all = [linux, shelf];
  assert.match(drawPage(shelf, shelf.chapters[0], { books: all }), new RegExp(`href="../linux/${chapter.slug}.html"`));
  assert.match(drawPage(linux, chapter, { books: all }), /href="..\/theory-os\/01-sample.html"/);
  assert.doesNotMatch(drawPage(linux, linux.chapters[2], { books: all }), /theory-os/);
});

test('개념 정리는 질문으로 시작하고 정리로 끝난다', () => {
  const shelf = theoryBook('linux/01-process-thread');
  const html = drawPage(shelf, shelf.chapters[0], { books: [books.find((b) => b.slug === 'linux'), shelf] });
  const order = ['왜 그럴까요?', '<span class="no">1</span>하나</h2>', 'data-player', '처음 질문의 답입니다.', '이해했는지 확인하기', '면접에서 묻는다면', '남은 질문은 무엇일까요?', '더 읽을거리'].map((t) => html.indexOf(t));
  assert.ok(!order.includes(-1));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

const CONCEPTS = [{ id: 'concepts', title: '개념 정리', about: '이론을 차례로 봅니다.' }];

test('개념 정리는 제 묶음에 놓이고, 증상 대신 주제 이름과 용어로 찾게 한다', () => {
  const shelf = { ...theoryBook('linux/01-process-thread'), shelf: 'concepts' };
  const html = indexPage([shelf], CONCEPTS);
  assert.match(html, /id="shelf-concepts"[^>]*><div><h3>개념 정리<\/h3>/);
  const [entry] = searchIndex({ books: [shelf], videos: [], techniques: [], glossary: [] });
  assert.equal(entry.about, outline[0].topic);
  assert.ok(entry.words.includes(shelf.chapters[0].terms[0].term));
});

const sampleHtml = (chapters) => {
  const linux = books.find((b) => b.slug === 'linux');
  const shelf = { ...theoryBook('linux/01-process-thread'), shelf: 'concepts', ...(chapters && { chapters }) };
  return { html: drawPage(shelf, shelf.chapters[0], { books: [linux, shelf] }), index: bookPage(shelf, { videos: [], shelf: CONCEPTS[0] }) };
};

test('개념 정리의 목차는 모두 있는 자리를 가리킨다', () => {
  const { html } = sampleHtml();
  const targets = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  assert.equal(targets.length, 5);
  assert.ok(targets.every((id) => html.includes(`id="${id}"`)));
});

test('아직 쓰지 않은 장은 제목만 보이고 쓴 장은 이어진다', () => {
  const waiting = sampleHtml();
  assert.match(waiting.html, /2장\. 다음 견본 \(준비 중\)/);
  assert.doesNotMatch(waiting.html + waiting.index, /href="[^"]*02-later/);
  const [first] = theoryBook('linux/01-process-thread').chapters;
  const written = sampleHtml([first, { ...first, slug: '02-later', title: '다음 견본', number: 2 }]);
  assert.match(written.html, /href="02-later.html">2장\. 다음 견본/);
  assert.match(written.index, /href="02-later.html"/);
});

test('한 줄 정의가 있는 절은 번호, 묶음 이름, 정리를 갖춘 틀로 그린다', () => {
  const shelf = theoryBook('linux/01-process-thread');
  Object.assign(shelf.chapters[0].sections[0], { group: '무엇인가', key: '한 줄 정의', wrap: ['기억할 것'] });
  shelf.chapters[0].sections[0].blocks.push({ heading: '작은 제목' }, { points: [{ term: '가', is: '첫째' }, { term: '나', is: '둘째' }] }, { example: { title: '장면', body: ['예시 글'] } }, { scene: { title: '주방', image: 'kitchen.webp', alt: '요리사 셋', pairs: [{ seen: '요리사', means: '스레드' }], note: '함께 씁니다.' } });
  const html = drawPage(shelf, shelf.chapters[0], { books: [shelf, ...readBooks('content').filter((b) => b.slug === 'linux')] });
  assert.match(html, /<p class="group-name">무엇인가<\/p><section class="part framed" id="part-1"><h2><span class="no">1<\/span>/);
  assert.match(html, /<p class="key">한 줄 정의<\/p>/);
  assert.match(html, /<h3 class="topic">작은 제목<\/h3><dl class="points">/);
  assert.match(html, /<span>예시<\/span> 장면/);
  assert.match(html, /<img src="images\/kitchen.webp" alt="요리사 셋"[^>]*><dl class="pairs"><div><dt>요리사<\/dt><dd>스레드<\/dd>/);
  assert.match(html, /<div class="wrap"><strong>정리<\/strong><ul><li>기억할 것/);
  assert.match(html, /<section class="part framed" id="part-2"><h2><span class="no">2<\/span>[^<]*<\/h2><(?!p class="key")/);
});

test('핵심 항목은 이름이 길 때만 넓은 이름 칸을 쓴다', () => {
  const draw = (term) => {
    const shelf = structuredClone(books.find((b) => b.kind === 'theory'));
    shelf.chapters[0].sections[0].blocks.push({ points: [{ term, is: '첫째' }, { term: '나', is: '둘째' }] });
    return drawPage(shelf, shelf.chapters[0], { books });
  };
  assert.match(draw('READ COMMITTED'), /<dl class="points long"><div><dt>READ COMMITTED/);
  assert.match(draw('격리 수준'), /<dl class="points"><div><dt>격리 수준/);
});

test('기존 책의 장도 목차와 번호가 있는 틀로 그리고 목차는 있는 자리를 가리킨다', () => {
  for (const book of readBooks('content').filter((b) => b.kind !== 'theory')) {
    const chapter = book.chapters.at(-1);
    const html = drawPage(book, chapter, { books: [book] });
    const targets = [...html.match(/<nav class="toc".*?<\/nav>/s)[0].matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    assert.equal(targets.length, chapter.sections.length + 2, book.slug);
    assert.ok(targets.every((id) => html.includes(`id="${id}"`)), book.slug);
    assert.equal(html.match(/<span class="no">/g).length, chapter.sections.length, book.slug);
  }
});
