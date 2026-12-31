import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkChapter, checkRelated, checkTheory, findPrivateWords } from '../src/schema.mjs';
import { outline, theory } from './theory-sample.mjs';

const chapter = () => JSON.parse(readFileSync('content/network/04-idle-timeout-502.json', 'utf8'));
const broken = (change) => {
  const value = chapter();
  change(value);
  return checkChapter(value).join('\n');
};

test('시범 장은 형식을 지킨다', () => assert.deepEqual(checkChapter(chapter()), []));

test('빠진 항목과 넘친 글자 수를 알려 준다', () => {
  assert.match(broken((c) => { c.conclusion = ''; }), /conclusion: 비어 있음/);
  assert.match(broken((c) => { c.sections[0].blocks[1].figure.note = '가'.repeat(171); }), /상한 170자/);
  assert.match(broken((c) => { c.sections = c.sections.slice(0, 2); }), /sections: 2개/);
});

test('없는 노드를 잇는 선과 없는 참여자를 찾아낸다', () => {
  assert.match(broken((c) => { c.sections[0].blocks[1].figure.diagram.edges[0].to = 'ghost'; }), /없는 노드 ghost/);
  assert.match(broken((c) => { c.animation.states[0].events[0].to = 'ghost'; }), /없는 참여자 ghost/);
});

test('개념 카드는 두 장부터 받고 한 장이면 거절한다', () => {
  const keepCards = (limit) => (c) => {
    let kept = 0;
    c.sections.forEach((s) => { s.blocks = s.blocks.filter((b) => !b.card || (kept += 1) <= limit); });
  };
  assert.doesNotMatch(broken(keepCards(2)), /개념 카드/);
  assert.match(broken(keepCards(1)), /개념 카드: 1개/);
});

test('화살표가 사라지는 상태 id를 거절한다', () => {
  assert.match(broken((c) => { c.animation.states[0].id = '502 배포'; }), /공백이 있음 "502 배포"/);
  assert.match(broken((c) => { delete c.animation.states[0].id; }), /상태 id가 비었거나/);
});

test('같은 질문에 답하는 그림을 거절한다', () => {
  assert.match(broken((c) => { c.sections[2].blocks[1].figure.answers = c.sections[0].blocks[1].figure.answers; }), /같은 질문/);
});

test('비공개 낱말은 대소문자와 관계없이 찾는다', () => {
  assert.equal(findPrivateWords('hello ACME', ['acme']).length, 1);
});

test('비교 표의 빠진 칸을 찾아낸다', () => {
  const table = { type: 'table', label: '비교', columns: ['하나', '둘'], rows: [{ label: '방법', cells: ['값'] }] };
  assert.match(broken((c) => { c.sections[0].blocks[1].figure.diagram = table; }), /칸 수가 열 수와 다름/);
});

test('선택 연습은 상황마다 모든 선택지를 판정하고 가장 알맞은 답은 하나다', () => {
  assert.match(broken((c) => { delete c.practice.cases[0].judge.off; }), /off의 판정이 없음/);
  assert.match(broken((c) => { c.practice.cases[0].judge.off.fit = 'best'; }), /가장 알맞은 선택은 하나/);
});

test('장의 위치는 책의 경로 안에 있어야 한다', () => {
  assert.match(checkChapter({ ...chapter(), place: ['달'] }, { path: ['서버'] }).join('\n'), /경로에 없는 위치 달/);
});

const brokenTheory = (change) => {
  const value = theory();
  change(value);
  return checkTheory(value, { outline }).join('\n');
};

test('개념 정리는 상황과 실험 없이도 형식을 지킨다', () => assert.deepEqual(checkTheory(theory(), { outline }), []));

test('개념 정리의 빠진 항목과 쓰지 않는 조각을 찾아낸다', () => {
  assert.match(brokenTheory((p) => { p.summary = []; }), /summary: 0개/);
  assert.match(brokenTheory((p) => { p.opening = ['단정합니다.', '또 단정합니다.']; }), /opening: 글 전체가 답할 질문이 없음/);
  assert.match(brokenTheory((p) => { p.quiz[1].options[0].correct = false; }), /quiz\[1\]: 정답은 하나/);
  assert.match(brokenTheory((p) => { p.sections[2].blocks.push({ experiment: { setup: '가', output: '나', reading: '다' } }); }), /쓰지 않는 조각 experiment/);
  assert.match(brokenTheory((p) => { p.sections[1].blocks[4].figure.answers = '첫 질문?'; }), /같은 질문/);
});

test('개념 정리가 가리키는 장은 있어야 한다', () => {
  const chapters = { slug: 'linux', chapters: [{ slug: '01-process-thread' }] };
  const shelf = (page) => ({ slug: 'theory-os', kind: 'theory', chapters: [{ ...page, slug: '01-sample' }] });
  const gone = { ...theory(), related: [{ chapter: 'linux/99-gone', why: '없음' }] };
  assert.deepEqual(checkRelated([chapters, shelf(theory())]), []);
  assert.match(checkRelated([chapters, shelf(gone)]).join('\n'), /없는 장 linux\/99-gone/);
});

test('개념 정리의 분량과 장 순서를 확인한다', () => {
  assert.match(brokenTheory((p) => { p.sections.slice(0, 2).forEach((part) => part.blocks.splice(0, 4, { text: '글' })); }), /분량: \d+자, 2500~15000자/);
  assert.match(brokenTheory((p) => { p.sections[0].blocks.push(...Array(50).fill({ text: '가'.repeat(250) })); }), /분량: \d+자, 2500~15000자/);
  assert.match(brokenTheory((p) => { p.slug = '09-gone'; }), /장 순서\(outline\)에 없는 장/);
  assert.match(brokenTheory((p) => { p.title = '다른 제목'; }), /outline\)에 적은 제목과 다름/);
  assert.match(brokenTheory((p) => { p.slug = '02-later'; p.title = '다음 견본'; }), /recap: 비어 있음/);
  assert.match(brokenTheory((p) => { delete p.next; }), /next: 비어 있음/);
  assert.match(brokenTheory((p) => { p.readings[0].url = 'http://example.com'; }), /readings\[0\].url/);
  assert.match(brokenTheory((p) => { p.interview = []; }), /interview: 0개/);
});

test('개념 정리의 한 줄 정의, 핵심 항목, 예시, 정리의 길이와 개수를 확인한다', () => {
  assert.match(brokenTheory((p) => { p.sections[0].key = '가'.repeat(91); }), /sections\[0\].key: 91자/);
  assert.match(brokenTheory((p) => { p.sections[0].wrap = []; }), /sections\[0\].wrap: 0개/);
  assert.match(brokenTheory((p) => { p.sections[0].blocks.push({ points: [{ term: '가', is: '뜻' }] }); }), /1개, 2~7개/);
  assert.match(brokenTheory((p) => { p.sections[0].blocks.push({ example: { title: '예', body: [] } }); }), /body: 0개/);
});

test('예시 그림에는 높이가 있고 색을 직접 적지 않는다', () => {
  const picture = (change) => broken((c) => { c.sections[0].blocks[1].figure.diagram = { type: 'picture', label: '그림', height: 10, art: '<circle r="3" class="a-ok"/>', ...change }; });
  assert.doesNotMatch(picture({}), /그림의 높이|클래스로만/);
  assert.match(picture({ height: 0 }), /그림의 높이가 없음/);
  assert.match(picture({ art: '<circle r="3" fill="#ff0000"/>' }), /클래스로만/);
});

test('장의 개념 카드에는 그림이 있어야 한다', () => {
  assert.match(broken((c) => {
    const { card } = c.sections.flatMap((s) => s.blocks).find((b) => b.card);
    delete card.figure;
    delete card.animation;
  }), /그림이나 애니메이션이 있어야 함/);
});

test('층 구조의 없는 상자와 겹친 상자와 어긋난 단계를 찾아낸다', () => {
  const boxes = [{ id: 'a', label: '가', children: [{ id: 'b', label: '나' }] }];
  const layers = (change) => broken((c) => { c.sections[0].blocks[1].figure.diagram = { type: 'layers', label: '층', boxes, ...change }; });
  assert.doesNotMatch(layers({}), /상자/);
  assert.match(layers({ states: [{ id: 's', label: 's', nodes: { ghost: {} } }] }), /없는 상자 ghost/);
  assert.match(layers({ boxes: [...boxes, { id: 'b', label: '다' }] }), /겹침 "b"/);
  assert.match(layers({ states: [{ id: 's', label: 's', captions: ['하나'], steps: [{}, {}] }] }), /단계 수와 설명 수가 다름/);
});

test('삽화에는 실제 파일과 짝지은 설명이 있어야 한다', () => {
  const scene = { title: '주방', image: 'kitchen.webp', alt: '요리사 셋이 일하는 주방', pairs: [{ seen: '주방', means: '프로세스' }, { seen: '요리사', means: '스레드' }], note: '냉장고를 함께 씁니다.' };
  const page = theory();
  page.sections[0].blocks.push({ scene });
  assert.deepEqual(checkTheory(page, { outline, images: ['kitchen.webp'] }), []);
  assert.match(checkTheory(page, { outline, images: [] }).join('\n'), /삽화 파일이 없음: images\/kitchen.webp/);
  scene.pairs.pop();
  assert.match(checkTheory(page, { outline, images: ['kitchen.webp'] }).join('\n'), /pairs: 1개, 2~4개/);
});

test('기존 책의 장도 한 줄 정의와 정리의 길이를 확인하고 장면 삽화는 받지 않는다', () => {
  const page = chapter();
  Object.assign(page.sections[0], { key: '가'.repeat(91), wrap: [] });
  page.sections[1].blocks.push({ scene: { title: '주방', image: 'kitchen.webp', alt: '요리사', pairs: [{ seen: '가', means: '나' }, { seen: '다', means: '라' }], note: '함께 씁니다.' } });
  const problems = checkChapter(page).join('\n');
  assert.match(problems, /sections\[0\]\.key: 91자/);
  assert.match(problems, /sections\[0\]\.wrap: 0개/);
  assert.match(problems, /장면 삽화: 1개/);
});
