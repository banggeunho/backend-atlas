// 표는 모형으로, 스크립트는 Redis에서 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../redis-common/lab.mjs';
import { rewind, sale, STOCK } from './model.mjs';

const book = openChapter('traffic/09-stock-gate');
const comma = (n) => n.toLocaleString('en');
const rowsOf = (index) => book.experimentRows(index).map((row) => row.slice(1));
let lab;
const scene = (name) => lab.run('surge-stock-gate/scenes.mjs', name);
before(async () => { lab = await startLab({ name: 'node-redis-stock-gate', product: process.env.LAB_PRODUCT, lifetime: 300 }); });
after(() => lab?.stop());

test('표: 문의 크기와 DB가 받은 주문', () => {
  const rows = [{}, { gate: STOCK }, { gate: STOCK, giveBack: true }, { gate: 33_000 }].map(sale)
    .map(({ asked, sold, wait }) => [`${comma(asked)}건`, `${comma(sold)}개`, wait ? `${Math.round(wait)}초` : '바로']);
  assert.deepEqual(rowsOf(0), rows);
});

test('표: 문의 숫자가 뒤로 돌아갈 때', () => {
  const rows = [{}, { at: 0.5, lost: 0.2 }, { at: 30, refill: true }].map(rewind).map(({ passed, over }) => [`${comma(passed)}건`, `${comma(over)}개`]);
  assert.deepEqual(rowsOf(1), rows);
});

test('스크립트: 함께 와도 남은 수만큼만, 같은 주문은 한 자리만', async () => {
  const { yes, no, left, passed } = await scene('together');
  assert.deepEqual({ left, passed }, { left: '0', passed: 100 });
  assert.equal(yes, 200); // 주문마다 두 번씩 보냈다
  assert.equal(no, 800);
});

test('스크립트: 문이 없으면 다 팔림과 다르게 답하고, 돌려주기는 한 번만 된다', async () => {
  assert.deepEqual(await scene('missing'), { enter: -1, back: 0, left: null, passed: 0 });
  assert.deepEqual(await scene('back'), { steps: [1, 0, 0, 1, 0, 1], left: '0', passed: 1 });
  assert.deepEqual(await scene('lateBack'), { steps: [1, 1, 1, 0, 1], left: '1', passed: 0 });
  assert.deepEqual(await scene('backAfterLoss'), { back: 1, left: null, passed: 0 });
});
