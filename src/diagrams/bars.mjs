import { textWidth } from '../text.mjs';
import { WIDTH, stepAttr, svg, textBlock } from './svg.mjs';

const LEFT = 12;
const RIGHT = 12;

const drawRow = (row, y, max) => {
  const full = WIDTH - LEFT - RIGHT;
  const scale = (value) => (value / max) * full;
  const x = LEFT + scale(row.start ?? 0);
  const width = Math.max(scale(row.value), row.value > 0 ? 3 : 0);
  const valueText = row.display ?? String(row.value);
  const inside = width > textWidth(valueText, 12) + 14;
  const outsideX = Math.min(x + width + 6, WIDTH - RIGHT - textWidth(valueText, 12));
  return [
    `<g${stepAttr(row.step)}>`,
    textBlock({ x: LEFT, y: y + 12, lines: [row.label], size: 12, anchor: 'start', cls: 'node-label' }),
    `<rect x="${LEFT}" y="${y + 19}" width="${full}" height="20" rx="3" class="track"/>`,
    `<rect x="${x}" y="${y + 19}" width="${width}" height="20" rx="3" class="bar f-${row.tone ?? 'normal'}"/>`,
    textBlock({ x: inside ? x + 7 : outsideX, y: y + 33, lines: [valueText], size: 12, anchor: 'start', cls: inside ? 'bar-in' : 'node-label' }),
    '</g>',
  ].join('');
};

export const bars = (data, state, id) => {
  const rows = state.rows ?? data.rows;
  const longest = Math.max(...rows.map((r) => (r.start ?? 0) + r.value));
  const max = Math.max(state.max ?? data.max ?? 0, longest);
  const body = rows.map((row, i) => drawRow(row, 8 + i * 52, max)).join('');
  return svg({ id, height: rows.length * 52 + 8, label: data.label, body });
};
