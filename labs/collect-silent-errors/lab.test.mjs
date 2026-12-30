// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { EVENTS, play } from './shapes.mjs';

const book = openChapter('data-collection/12-silent-errors');
const checks = await book.evaluate('바뀐 비율과 가운데 값 보기', {}, ['middle', 'shapeOf', 'mustHold']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-silent', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());
const rowsOf = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
const held = (yes) => (yes ? '붙잡음' : '지나감');

test('표: 견주는 방법마다 알아채는 틀림이 다르다', () => {
  const rows = Object.values(EVENTS).map((event) => play(event, checks)).map(({ all, group, sample }) => [held(all), held(group), `${sample}개`]);
  assert.deepEqual(rows, rowsOf(0));
});

test('평소의 날과 바뀐 것이 없는 날은 지나간다', () => {
  const seen = play({ days: 42 }, checks);
  assert.deepEqual(seen, { all: false, group: false, sample: 0 });
  assert.deepEqual([checks.shapeOf([], 0), checks.shapeOf([{ before: 1, now: 1 }], 2)], [{ paired: 0, far: 0, ratio: 1 }, { paired: 0.5, far: 0, ratio: 1 }]);
  assert.deepEqual([checks.middle([1, 300, 1, 1, 1]), checks.middle([0.1, 0.11, 0.1, 0.1, 0.1]), checks.middle([1, 3])], [1, 0.1, 2]);
});

test('짝이 없거나, 오르내림이 섞여 가운데 값이 평소 같아도 붙잡는다', () => {
  const pairs = (list) => list.flatMap(([count, now]) => Array.from({ length: count }, () => ({ before: 1, now })));
  const held = ([list, known = 100]) => checks.mustHold(checks.shapeOf(pairs(list), known));
  assert.deepEqual([[[]], [[[49, 0.5], [49, 1.5], [2, 1.01]]], [[[99, 1], [1, 300]]], [[[1, 1]], 2000], [[[95, 1]]]].map(held), [true, true, false, true, false]);
  assert.equal(checks.shapeOf(pairs([[50, 0.5], [50, 1.5]]), 100).ratio, 1);
});

test('표: 틀린 실행이 마지막으로 바꾼 상품만 되돌린다', async () => {
  const { steps, everything, mine, again, old, late, chain, covered } = await lab.run('collect-silent-errors/scenes.mjs');
  assert.deepEqual(steps, { early: 0, passed: [1, 0], applied: [900, 0], fixed: 120 });
  assert.deepEqual([everything, mine].map(({ changed, wrong }) => [`${changed}개`, `${wrong}개`]), rowsOf(1));
  assert.deepEqual([again, old, late], [0, 780, 780]);
  assert.deepEqual(chain, { counts: [10, 10], price: 38001, run: 1 });
  assert.equal(covered, 40000);
});
