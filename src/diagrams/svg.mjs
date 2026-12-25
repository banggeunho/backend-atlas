import { escapeHtml, textWidth, wrap } from '../text.mjs';

export const WIDTH = 360;
export const TONES = ['normal', 'ok', 'warn', 'bad', 'muted'];

export const stepAttr = (step) => (step ? ` data-step="${step}"` : '');

export const textBlock = ({ x, y, lines, size = 12, anchor = 'middle', cls = '' }) => {
  const spans = lines.map(
    (line, i) => `<tspan x="${x}" dy="${i === 0 ? 0 : size * 1.35}">${escapeHtml(line)}</tspan>`,
  );
  return `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" class="${cls}">${spans.join('')}</text>`;
};

export const tag = ({ x, y, text, tone = 'normal', max = 130, size = 11 }) => {
  const lines = wrap(text, max, size);
  const width = Math.max(...lines.map((l) => textWidth(l, size))) + 10;
  const height = lines.length * size * 1.35 + 5;
  const left = Math.min(Math.max(x - width / 2, 1), WIDTH - width - 1);
  return textBlock({ x: left + width / 2, y: y - height / 2 + size + 1, lines, size, cls: `halo t-${tone}` });
};

export const arrowDefs = (id) =>
  `<defs>${TONES.map(
    (t) =>
      `<marker id="${id}-${t}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0.6 L7.4 4 L0 7.4 z" class="f-${t}"/></marker>`,
  ).join('')}</defs>`;

export const svg = ({ id, height, label, body }) =>
  `<svg viewBox="0 0 ${WIDTH} ${Math.ceil(height)}" role="img" aria-label="${escapeHtml(label)}">${arrowDefs(id)}${body}</svg>`;
