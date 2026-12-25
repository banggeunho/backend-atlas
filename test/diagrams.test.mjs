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
