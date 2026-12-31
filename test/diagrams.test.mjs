import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderState } from '../src/diagrams/index.mjs';

const flow = {
  type: 'flow',
  label: '두 갈래',
  nodes: [{ id: 'a', label: 'A', col: 0, row: 0 }, { id: 'b', label: 'B', col: 0, row: 1 }],
  edges: [{ id: 'e', from: 'a', to: 'b' }],
};
const draw = (edge) => renderState(flow, { id: 's', edges: { e: edge } }, 'x');

test('쓰는 길에만 움직이는 점이 있다', () => {
  assert.match(draw({}), /class="packet/);
  assert.doesNotMatch(draw({ tone: 'muted' }), /class="packet/);
  assert.doesNotMatch(draw({ blocked: true }), /class="packet/);
});

test('숨긴 길은 그리지 않는다', () => assert.doesNotMatch(draw({ hidden: true }), /class="edge/));

test('막대는 최댓값을 작게 적어도 그림 밖으로 나가지 않는다', () => {
  const bars = { type: 'bars', label: '시간', max: 18, states: [] };
  const html = renderState(bars, { id: 's', rows: [{ label: '가', value: 23 }] }, 'x');
  const [track, bar] = ['track', 'bar'].map((c) => Number(html.match(new RegExp(`width="([\\d.]+)"[^>]*class="${c}`))[1]));
  assert.ok(bar <= track);
});

test('상태에서 노드 이름을 바꾸면 그림에도 바뀐다', () => {
  const html = renderState(flow, { id: 's', nodes: { b: { label: '새이름' } } }, 'x');
  assert.match(html, /새이름/);
  assert.doesNotMatch(html, />B</);
});

test('도중에 사라진 메시지는 받는 쪽에 닿지 않는다', () => {
  const sequence = { type: 'sequence', label: '손실', actors: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] };
  const message = { type: 'message', from: 'a', to: 'b', at: 0, arrive: 1, label: '1번' };
  const endOf = (event) => {
    const html = renderState(sequence, { id: 's', events: [event] }, 'x');
    const [, x, y] = html.match(/<path d="M[\d.]+ [\d.]+ L([\d.]+) ([\d.]+)"/).map(Number);
    return { x, y, arrow: html.includes('marker-end') };
  };
  const arrived = endOf(message);
  const lost = endOf({ ...message, lost: true });
  assert.ok(lost.x < arrived.x - 20 && lost.y < arrived.y);
  assert.deepEqual([arrived.arrow, lost.arrow], [true, false]);
});

const nested = {
  type: 'layers',
  label: '포함 관계',
  boxes: [{ id: 'out', label: '바깥', dir: 'row', children: [{ id: 'l', label: '왼쪽', sub: '1' }, { id: 'r', label: '오른쪽', children: [{ id: 'in', label: '안쪽' }] }] }],
};
const boxesOf = (html) =>
  [...html.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));

test('층 구조의 안쪽 상자는 바깥 상자를 벗어나지 않는다', () => {
  const [out, ...rest] = boxesOf(renderState(nested, { id: 's' }, 'x'));
  assert.equal(rest.length, 3);
  assert.ok(out[0] >= 0 && out[0] + out[2] <= 360);
  assert.ok(rest.every(([x, y, w, h]) => x >= out[0] && y >= out[1] && x + w <= out[0] + out[2] + 0.01 && y + h <= out[1] + out[3] + 0.01));
});

test('층 구조의 바뀐 값은 다음 단계에 남고 강조는 그 단계에만 있다', () => {
  const steps = [{}, { nodes: { l: { sub: '2', tone: 'warn' } } }, {}];
  const frames = renderState(nested, { id: 's', steps }, 'x').split('<g data-step').slice(1);
  assert.deepEqual(frames.map((f) => /class="node-sub"[^]*?>(\d)</.exec(f)[1]), ['1', '2', '2']);
  assert.deepEqual(frames.map((f) => f.includes('n-warn')), [false, true, false]);
});

test('층 구조에서 숨긴 상자는 그리지 않지만 자리는 남긴다', () => {
  const heightOf = (html) => html.match(/viewBox="0 0 360 (\d+)"/)[1];
  const all = renderState(nested, { id: 's' }, 'x');
  const hidden = renderState(nested, { id: 's', nodes: { r: { hidden: true } } }, 'x');
  assert.doesNotMatch(hidden, /오른쪽|안쪽/);
  assert.equal(heightOf(hidden), heightOf(all));
});

test('표의 첫 칸에 있는 짧은 영어 낱말만 꺾이지 않게 한다', () => {
  const row = (label) => renderState({ type: 'table', label: '비교', columns: ['뜻'], rows: [{ label, cells: ['값'] }] }, { id: 's' }, 'x');
  for (const label of ['DELETE', '2xx', '`GET`']) assert.match(row(label), /<th scope="row" class="word">/);
  for (const label of ['데이터베이스', 'max age 값', 'hotkeys-sampling-percentage']) assert.doesNotMatch(row(label), /class="word"/);
});
