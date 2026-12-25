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
