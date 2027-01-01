import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { readBooks, readVideos } from '../src/content.mjs';
import { glyph, hasGlyph } from '../src/glyphs.mjs';
import { darkSide, drawThumbnail, splitValue } from '../src/thumbnail.mjs';

const figure = (value, tone) => ({ value, label: '설명', tone });

test('긴 값만 두 줄로, 너비가 비슷하게 나눈다', () => {
  assert.deepEqual(splitValue('3초'), ['3초']);
  assert.deepEqual(splitValue('로그인 확인 실패'), ['로그인', '확인 실패']);
  assert.deepEqual(splitValue('21GiB → 343MiB'), ['21GiB', '→ 343MiB']);
});

test('문제를 보여 주는 값을 어둡게 칠하고, 가릴 수 없으면 뒤의 값을 고른다', () => {
  assert.equal(darkSide([figure('6시간', 'bad'), figure('10분', 'ok')]), 0);
  assert.equal(darkSide([figure('0번', 'ok'), figure('20초', 'bad')]), 1);
  assert.equal(darkSide([figure('1번', 'plain'), figure('2번', 'plain')]), 1);
});

test('썸네일은 묶음의 색과 두 값을 담고 글자를 안전하게 적는다', () => {
  const html = drawThumbnail({ figures: [figure('a<b', 'ok'), figure('20초', 'bad')] }, { slug: 'kafka', shelf: 'between' });
  assert.match(html, /class="thumb r-between"/);
  assert.match(html, /a&#60;b/);
  assert.match(html, /panel dark"><b[^>]*>20초/);
});

test('모든 책에 기호가 있고 모든 영상에 썸네일이 있다', () => {
  assert.deepEqual(readBooks('content').filter((b) => !hasGlyph(b.slug)).map((b) => b.slug), []);
  assert.match(glyph('kafka'), /^<svg class="glyph"/);
  assert.deepEqual(readVideos('videos').filter((v) => !existsSync(`videos/thumbs/${v.id}.webp`)).map((v) => v.id), []);
});
