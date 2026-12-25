import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBooks } from '../src/content.mjs';
import { chapterPage } from '../src/page.mjs';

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
  pages.forEach(({ chapter, html }) => assert.ok(!/NaN|undefined/.test(html), chapter.slug));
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
