import { wrap } from '../text.mjs';
import { WIDTH, stepAttr, svg, tag, textBlock } from './svg.mjs';

const ROW_GAP = 60;
const PAD = 16;
const GROUP_PAD = 9;

const measure = (node, state, cellWidth) => {
  const { label, sub } = { ...node, ...state.nodes?.[node.id] };
  const labelLines = wrap(label, cellWidth - 14, 13);
  const subLines = sub ? wrap(sub, cellWidth - 12, 10.5) : [];
  return { labelLines, subLines, height: 18 + labelLines.length * 17 + subLines.length * 14 };
};

const layout = (data, state) => {
  const cols = Math.max(...data.nodes.map((n) => n.col)) + 1;
  const gap = cols === 1 ? 0 : 46;
  const cell = Math.min((WIDTH - PAD * 2 - gap * (cols - 1)) / cols, 210);
  const used = cell * cols + gap * (cols - 1);
  const start = (WIDTH - used) / 2;
  const sized = data.nodes.map((n) => ({ ...n, ...measure(n, state, cell) }));
  const rows = [...new Set(sized.map((n) => n.row))].sort((a, b) => a - b);
  const tops = new Map();
  let y = data.groups?.length ? 18 : 12;
  for (const row of rows) {
    const height = Math.max(...sized.filter((n) => n.row === row).map((n) => n.height));
    tops.set(row, { y, height });
    y += height + ROW_GAP;
  }
  const boxes = new Map(
    sized.map((n) => {
      const top = tops.get(n.row);
      const box = { ...n, x: start + n.col * (cell + gap), y: top.y + (top.height - n.height) / 2, w: cell, h: n.height };
      return [n.id, box];
    }),
  );
  return { boxes, height: y - ROW_GAP + (data.groups?.length ? 32 : 12) };
};

const horizontal = (a, b, shift) => {
  const right = b.x > a.x;
  const y1 = a.y + a.h / 2 + shift;
  const y2 = b.y + b.h / 2 + shift;
  return right ? [a.x + a.w, y1, b.x, y2] : [a.x, y1, b.x + b.w, y2];
};

const vertical = (a, b, shift) => {
  const down = b.y > a.y;
  const x1 = a.x + a.w / 2 + shift;
  const x2 = b.x + b.w / 2 + shift;
  return down ? [x1, a.y + a.h, x2, b.y] : [x1, a.y, x2, b.y + b.h];
};

const endpoints = (a, b, shift) => (a.row === b.row ? horizontal(a, b, shift) : vertical(a, b, shift));

const drawEdge = (edge, state, boxes, id) => {
  const view = { ...edge, ...state.edges?.[edge.id] };
  if (view.hidden) return '';
  const tone = view.tone ?? 'normal';
  const [x1, y1, x2, y2] = endpoints(boxes.get(edge.from), boxes.get(edge.to), edge.shift ?? 0);
  const dash = view.dash ? ' stroke-dasharray="4 4"' : '';
  const line = `<path d="M${x1} ${y1} L${x2} ${y2}" class="edge s-${tone}"${dash} marker-end="url(#${id}-${tone})"/>`;
  const mark = view.blocked
    ? `<path d="M${(x1 + x2) / 2 - 5} ${(y1 + y2) / 2 - 5} l10 10 m0 -10 l-10 10" class="cross"/>`
    : view.tone === 'muted' ? '' : `<circle r="3.6" class="packet f-${tone}" style="offset-path:path('M${x1} ${y1} L${x2} ${y2}')"/>`;
  const labelX = (x1 + x2) / 2 + (edge.labelShift ?? 0);
  const label = view.label ? tag({ x: labelX, y: (y1 + y2) / 2, text: view.label, tone, max: 150 }) : '';
  return `<g${stepAttr(view.step)}>${line}${mark}${label}</g>`;
};

const drawNode = (box, state) => {
  const view = { ...box, ...state.nodes?.[box.id] };
  const tone = view.tone ?? 'normal';
  const cx = box.x + box.w / 2;
  return [
    `<g${stepAttr(view.step)}><rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="${box.round ? box.h / 2 : 5}" class="node n-${tone}"/>`,
    textBlock({ x: cx, y: box.y + 21, lines: box.labelLines, size: 13, cls: 'node-label' }),
    textBlock({ x: cx, y: box.y + 21 + box.labelLines.length * 17, lines: box.subLines, size: 10.5, cls: 'node-sub' }),
    '</g>',
  ].join('');
};

const drawGroup = (group, boxes) => {
  const inside = group.nodes.map((n) => boxes.get(n));
  const x = Math.min(...inside.map((b) => b.x)) - GROUP_PAD;
  const y = Math.min(...inside.map((b) => b.y)) - GROUP_PAD;
  const w = Math.max(...inside.map((b) => b.x + b.w)) + GROUP_PAD - x;
  const h = Math.max(...inside.map((b) => b.y + b.h)) + GROUP_PAD + 16 - y;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" class="group"/>${textBlock({ x: x + 8, y: y + h - 7, lines: [group.label], size: 10.5, anchor: 'start', cls: 'group-label' })}`;
};

export const flow = (data, state, id) => {
  const { boxes, height } = layout(data, state);
  const body = [
    ...(data.groups ?? []).map((g) => drawGroup(g, boxes)),
    ...data.edges.map((e) => drawEdge(e, state, boxes, id)),
    ...[...boxes.values()].map((b) => drawNode(b, state)),
  ].join('');
  return svg({ id, height, label: data.label, body });
};

