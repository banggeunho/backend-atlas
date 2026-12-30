// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { DESIGNS, run } from './world.mjs';

const book = openChapter('data-collection/16-design-practice');
const { lapMin } = await book.evaluate('한 바퀴에 걸리는 시간', {}, ['lapMin']);
const { verdictOf } = await openChapter('data-collection/11-missing-or-gone').evaluate('답을 네 가지로 가르기', {}, ['verdictOf']);
const { shapeOf, mustHold } = await openChapter('data-collection/12-silent-errors').evaluate('바뀐 비율과 가운데 값 보기', {}, ['shapeOf', 'mustHold']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-design', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());

test('표: 하나씩 빼면 다른 모양으로 틀린다', () => {
  const rows = DESIGNS.map((design) => run(design, { verdictOf, shapeOf, mustHold }).map((n) => `${n}개`));
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('원고에 적은 한 바퀴의 시간이 맞다', () => {
  const [ga, na] = [{ items: 400_000, perCall: 100, perSec: 5 }, { items: 1_200_000, perCall: 50, perSec: 1 }];
  assert.equal(Math.round(lapMin(ga) * 60), 800);
  assert.equal(Math.round(lapMin(na)), 400);
  assert.equal(Math.round(lapMin({ ...na, items: 30_000 })), 10);
  assert.equal(Math.round(lapMin({ ...na, items: 1_170_000 }, 5 / 6)), 468);
});

test('두 워커가 다른 상품을 집고, 답을 못 받은 것만 차례를 당긴다', async () => {
  assert.deepEqual(await lab.run('collect-design-practice/scenes.mjs'), {
    first: ['p1', 'p2'], second: ['p3', 'p4'], third: ['p5'], waits: [15, 60, 15, 480, 480],
  });
});
