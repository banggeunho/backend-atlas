// 표는 모형으로, SQL은 PostgreSQL에서 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { event } from './model.mjs';

const book = openChapter('traffic/10-reservation');
const comma = (n) => n.toLocaleString('en');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-surge-hold' }); });
after(() => lab?.stop());
const scene = (name) => lab.run('surge-reservation/scenes.mjs', name);

test('표: 맡아 두는 시간과 남은 재고', () => {
  const ways = [[60], [180], [180, 60], [300], [600], [1200]].map(([hold, more]) => event({ hold, more }));
  const rows = ways.map(({ soldBy, left, late }) => [soldBy ? `${Math.round(soldBy / 60)}분` : '95%에 못 미침', `${comma(left)}개`, `${comma(late)}명`]);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), rows);
  const sold = [ways[5], ways[1]].map(({ at10 }) => at10);
  const inside = book.figureOf('10시 10분에 재고가 0이라면 그 속은 어떨까?').rows.map(({ cells }) => cells.map((cell) => cell.text ?? cell));
  assert.deepEqual(inside, [sold.map(() => 0), sold.map((n) => 30_000 - n), sold].map((row) => row.map((n) => `${comma(n)}개`)));
});

test('SQL: 돌려놓는 작업 둘이 함께 돌아도 한 물건은 한 번만 더한다', async () => {
  assert.deepEqual(await scene('together'), { counts: [500, 500, 200, 0], left: 1200, told: 1200, states: { gone: 1200, held: 100 } });
});

test('SQL: 기한이 지나면 결제로 못 넘어가고, 결제 중인 것은 돌려놓지 않는다', async () => {
  assert.deepEqual(await scene('race'), { late: 0, ok: 1, back: [[2, 1]], paid: [0, 1, 0], left: 1, told: 1, states: { gone: 1, paid: 1 } });
});

test('SQL: 결제가 쥔 행은 기한이 지나도 돌려놓지 않는다', async () => {
  assert.deepEqual(await scene('overlap'), { ok: 1, during: 0, after: 0, left: 0, told: 0, states: { paying: 1 } });
});
