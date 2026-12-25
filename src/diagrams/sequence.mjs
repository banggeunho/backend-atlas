import { textWidth, wrap } from '../text.mjs';
import { WIDTH, stepAttr, svg, tag, textBlock } from './svg.mjs';

const TOP = 46;
const UNIT = 34;
const LOST_AT = 0.62;

const actorX = (actors) => {
  const edge = 48;
  const span = (WIDTH - edge * 2) / Math.max(actors.length - 1, 1);
  return new Map(actors.map((a, i) => [a.id, edge + span * i]));
};

const drawActor = (actor, x, bottom) => {
  const width = Math.min(Math.max(textWidth(actor.label, 12) + 16, 58), 94);
  const left = Math.min(Math.max(x - width / 2, 1), WIDTH - width - 1);
  return `<line x1="${x}" y1="${TOP - 8}" x2="${x}" y2="${bottom}" class="lifeline"/><rect x="${left}" y="8" width="${width}" height="28" rx="5" class="node n-normal"/>${textBlock({ x: left + width / 2, y: 26, lines: [actor.label], size: 12, cls: 'node-label' })}`;
};

// 도착하지 못한 메시지는 중간에서 끊고 ×로 끝낸다
const drawEnd = (event, x, y, tone, id) => {
  if (!event.lost) return { marker: ` marker-end="url(#${id}-${tone})"`, cross: '' };
  const cross = `<path d="M${x - 5} ${y - 5} l10 10 M${x + 5} ${y - 5} l-10 10" class="edge s-${tone} lost"/>`;
  return { marker: '', cross };
};

const drawMessage = (event, xs, id) => {
  const tone = event.tone ?? 'normal';
  const reach = event.lost ? LOST_AT : 1;
  const x1 = xs.get(event.from);
  const x2 = x1 + (xs.get(event.to) - x1) * reach;
  const y1 = TOP + event.at * UNIT;
  const y2 = y1 + ((event.arrive ?? event.at + 0.4) - event.at) * UNIT * reach;
  const end = event.lost ? x2 : x2 + (x2 > x1 ? -5 : 5);
  const { marker, cross } = drawEnd(event, x2, y2, tone, id);
  const path = `M${x1} ${y1} L${end} ${y2}`;
  const labelAt = event.labelAt ?? 0.5;
  const label = tag({ x: x1 + (x2 - x1) * labelAt, y: y1 + (y2 - y1) * labelAt - 1, text: event.label, tone, max: Math.abs(x2 - x1) - 14 });
  return `<g${stepAttr(event.step)}><path d="${path}" class="edge s-${tone}"${event.dash ? ' stroke-dasharray="4 4"' : ''}${marker}/><circle r="3.6" class="packet f-${tone}" style="offset-path:path('${path}')"/>${cross}${label}</g>`;
};

const drawBand = (event, xs) => {
  const tone = event.tone ?? 'normal';
  const x = xs.get(event.actor);
  const y = TOP + event.at * UNIT;
  const height = (event.until - event.at) * UNIT;
  const side = x > WIDTH / 2 ? -1 : 1;
  const max = event.max ?? 84;
  const lines = event.label ? wrap(event.label, max, 10.5) : [];
  const label = textBlock({ x: x + side * 10, y: y + height / 2 - (lines.length - 1) * 7 + 4, lines, size: 10.5, anchor: side > 0 ? 'start' : 'end', cls: `halo t-${tone}` });
  return `<g${stepAttr(event.step)}><rect x="${x - 5}" y="${y}" width="10" height="${height}" rx="2" class="band b-${tone}"/>${label}</g>`;
};

const drawMark = (event, xs) => {
  const x = xs.get(event.actor);
  const y = TOP + event.at * UNIT;
  return `<g${stepAttr(event.step)}><circle cx="${x}" cy="${y}" r="6" class="node n-${event.tone ?? 'normal'}"/>${tag({ x: event.x ?? x, y: y + 17, text: event.label, tone: event.tone, max: 120 })}</g>`;
};

const DRAW = { message: drawMessage, band: drawBand, mark: drawMark };

const bottomOf = (event) => event.until ?? event.arrive ?? event.at + 1;

export const sequence = (data, state, id) => {
  const xs = actorX(data.actors);
  const events = [...(data.events ?? []), ...(state.events ?? [])];
  const bottom = TOP + (Math.max(...events.map(bottomOf)) + 0.6) * UNIT;
  const order = { band: 0, message: 1, mark: 2 };
  const body = [
    ...data.actors.map((a) => drawActor(a, xs.get(a.id), bottom)),
    ...[...events].sort((a, b) => order[a.type] - order[b.type]).map((e) => DRAW[e.type](e, xs, id)),
  ].join('');
  return svg({ id, height: bottom + 8, label: data.label, body });
};
