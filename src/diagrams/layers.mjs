import { wrap } from '../text.mjs';
import { WIDTH, svg, textBlock } from './svg.mjs';

const MARGIN = 4;
const PAD = 9;
const GAP = 7;
const LABEL = 13;
const SUB = 11.5;

const linesOf = (box, width) => ({
  labelLines: wrap(box.label, width - 12, LABEL),
  subLines: box.sub ? wrap(box.sub, width - 12, SUB) : [],
});

const textHeight = ({ labelLines, subLines }) => labelLines.length * 17 + subLines.length * 15;

const widthsOf = (boxes, width) => {
  const total = boxes.reduce((sum, b) => sum + (b.weight ?? 1), 0);
  const free = width - GAP * (boxes.length - 1);
  return boxes.map((b) => (free * (b.weight ?? 1)) / total);
};

const measureChildren = (box, width) => {
  if (!box.children) return [];
  if (box.dir !== 'row') return box.children.map((c) => measure(c, width));
  const widths = widthsOf(box.children, width);
  return box.children.map((c, i) => measure(c, widths[i]));
};

const spanOf = (children, dir) => {
  const heights = children.map((c) => c.h);
  return dir === 'row' ? Math.max(...heights) : heights.reduce((sum, h) => sum + h, GAP * (children.length - 1));
};

const measure = (box, width) => {
  const lines = linesOf(box, width);
  const children = measureChildren(box, width - PAD * 2);
  const inner = children.length ? spanOf(children, box.dir) + PAD : 0;
  return { ...box, ...lines, children, w: width, h: textHeight(lines) + 14 + inner };
};

const drawBox = (box, x, y, h) => {
  const kind = box.children.length ? 'group' : 'node';
  const middle = x + box.w / 2;
  const top = box.children.length ? y + 19 : y + (h - textHeight(box)) / 2 + 13;
  return [
    `<rect x="${x}" y="${y}" width="${box.w}" height="${h}" rx="6" class="${kind} n-${box.tone ?? 'normal'}"/>`,
    textBlock({ x: middle, y: top, lines: box.labelLines, size: LABEL, cls: 'node-label' }),
    textBlock({ x: middle, y: top + box.labelLines.length * 17, lines: box.subLines, size: SUB, cls: 'node-sub' }),
  ].join('');
};

const drawChildren = (box, x, y, h) => {
  const top = y + textHeight(box) + 14;
  const row = box.dir === 'row';
  const rowHeight = y + h - PAD - top;
  let [left, down] = [x + PAD, top];
  return box.children.map((child) => {
    const drawn = draw(child, left, down, row ? rowHeight : child.h);
    if (row) left += child.w + GAP;
    else down += child.h + GAP;
    return drawn;
  }).join('');
};

const draw = (box, x, y, h) => (box.hidden ? '' : drawBox(box, x, y, h) + drawChildren(box, x, y, h));

const withChanges = (boxes, changes) =>
  boxes.map((b) => ({ ...b, ...changes?.[b.id], ...(b.children && { children: withChanges(b.children, changes) }) }));

const dropTone = ({ tone, ...rest }) => rest;

// 앞 단계에서 바뀐 값은 남고, 강조(tone)는 그 단계에서만 보인다.
const addStep = (shown, { nodes = {} }) => {
  const kept = Object.fromEntries(Object.entries(shown).map(([id, change]) => [id, dropTone(change)]));
  const changed = Object.entries(nodes).map(([id, change]) => [id, { ...kept[id], ...change }]);
  return { ...kept, ...Object.fromEntries(changed) };
};

const framesOf = ({ nodes = {}, steps }) => {
  if (!steps) return [nodes];
  return steps.reduce((frames, step) => [...frames, addStep(frames.at(-1) ?? nodes, step)], []);
};

const drawFrame = (boxes) => {
  let y = MARGIN;
  const body = boxes.map((box) => measure(box, WIDTH - MARGIN * 2)).map((box) => {
    const drawn = draw(box, MARGIN, y, box.h);
    y += box.h + GAP;
    return drawn;
  }).join('');
  return { body, height: y - GAP + MARGIN };
};

const asStep = ({ body }, index) =>
  `<g data-step="${index + 1}" data-until="${index + 1}"${index ? ' class="later"' : ''}>${body}</g>`;

export const layers = (data, state, id) => {
  const frames = framesOf(state).map((changes) => drawFrame(withChanges(data.boxes, changes)));
  const height = Math.max(...frames.map((f) => f.height));
  const body = state.steps ? frames.map(asStep).join('') : frames[0].body;
  return svg({ id, height, label: data.label, body });
};
