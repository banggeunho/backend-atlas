import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBooks } from '../src/content.mjs';
import { chapterPage, drawOutput } from '../src/page.mjs';

const pages = readBooks('content').flatMap((b) => b.chapters.map((c) => ({ chapter: c, html: chapterPage(b, c) })));

test('모든 장의 애니메이션 단계에는 설명과 움직임이 함께 있다', () => {
  for (const { chapter } of pages) {
    for (const state of chapter.animation.states) {
      const steps = new Set((state.events ?? [...Object.values(state.edges ?? {}), ...Object.values(state.nodes ?? {})]).map((e) => e.step));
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
  for (const { chapter, html } of pages) {
    const order = ['<h2>상황</h2>', '<h2>먼저 알아둘 것</h2>', 'data-player', 'class="conclusion"', 'data-predict', 'data-practice'].map((m) => html.indexOf(m));
    assert.ok(order.every((at, i) => at > (order[i - 1] ?? -1)), chapter.slug);
  }
});

test('실험 출력의 열 수는 모든 줄이 같다', () => {
  for (const { chapter, html } of pages) {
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
