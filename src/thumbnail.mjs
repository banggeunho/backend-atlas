import { glyph } from './glyphs.mjs';
import { escapeHtml } from './text.mjs';

export const SIZE = { width: 960, height: 540 };
const PANEL_WIDTH = 408;
const MAX_FONT = 136;

const emWidth = (value) => [...value].reduce((sum, c) => sum + (c > '\u1100' ? 0.9 : c === ' ' ? 0.26 : 0.62), 0);

// 긴 값은 한 칸에 들어가도록 두 줄로 나눈다.
export const splitValue = (value) => {
  const words = value.split(' ');
  if (emWidth(value) <= 4 || words.length < 2) return [value];
  const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]).filter(([head]) => !head.endsWith('→'));
  const widest = (lines) => Math.max(...lines.map(emWidth));
  return cuts.reduce((best, cut) => (widest(cut) < widest(best) ? cut : best));
};

const fontSize = (lines) => Math.min(lines.length > 1 ? 112 : MAX_FONT, Math.floor(PANEL_WIDTH / Math.max(...lines.map(emWidth))));

// 두 값 가운데 문제를 보여 주는 쪽을 어둡게 칠한다. 가릴 수 없으면 뒤의 값이 문제다.
export const darkSide = ([first, second]) => (first.tone === 'bad' && second.tone !== 'bad' ? 0 : 1);

const panel = ({ value, label }, dark) => {
  const lines = splitValue(value);
  return `<div class="panel${dark ? ' dark' : ''}"><b style="font-size:${fontSize(lines)}px">${lines.map(escapeHtml).join('<br>')}</b><span>${escapeHtml(label)}</span></div>`;
};

export const drawThumbnail = (video, book) => {
  const dark = darkSide(video.figures);
  return `<div class="thumb r-${book.shelf}">${glyph(book.slug)}${video.figures.map((f, i) => panel(f, i === dark)).join('')}</div>`;
};

const STYLE = `*{box-sizing:border-box;margin:0}body{width:3840px;display:grid;grid-template-columns:repeat(4,960px);font-family:'Pretendard Variable';word-break:keep-all}
.thumb{position:relative;width:960px;height:540px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));background:var(--region);color:var(--map-ink);overflow:hidden}
.panel{padding:150px 34px 30px;display:flex;flex-direction:column;justify-content:space-between}
.panel b{font-weight:800;line-height:1.08;letter-spacing:-.045em;white-space:nowrap}
.panel span{font-size:40px;font-weight:650;line-height:1.28;letter-spacing:-.02em;text-wrap:balance}
.dark{background:var(--map-ink);color:var(--region)}
.glyph{position:absolute;left:34px;top:34px;width:96px;height:96px}
.thumb:has(.panel.dark:nth-child(2))>.glyph{color:var(--region)}`;

export const thumbnailSheet = (drawn, css) =>
  `<!doctype html><html lang="ko"><meta charset="utf-8"><link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable.min.css"><style>${css}${STYLE}</style><body>${drawn.join('')}</body></html>`;
