// 표를 다시 얻고, 글에서 쓴 수가 기록에서 나오는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { CHANGES, closeness, crossing, CUTS, pairs, T1, T2 } from './scenes.mjs';

const book = openChapter('service-evolution/03-cut-line');
test('표: 함께 바뀐 짝', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 자르는 선', () => assert.deepEqual(book.experimentRows(1), T2()));
test('글에서 쓴 수', () => {
  assert.equal(CHANGES.length, 240);
  assert.equal(pairs().length, 28);
  const [, cut] = CUTS.find(([name]) => name === '결제만 따로');
  assert.equal(Math.round(crossing(CHANGES, cut) * 240), 48);
});
test('셈: 하나도 함께 바뀌지 않으면 0, 늘 함께면 1', () => {
  const at = (area) => ({ area });
  assert.equal(closeness([[at('가')], [at('나')]], '가', '나'), 0);
  assert.equal(closeness([[at('가'), at('나')]], '가', '나'), 1);
});
