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
