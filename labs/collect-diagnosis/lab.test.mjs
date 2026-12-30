// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { makeWorld, score, waysOf } from './world.mjs';

const book = openChapter('data-collection/15-diagnosis');
const { firstWrong } = await book.evaluate('처음 틀린 칸 찾기', {}, ['firstWrong']);
let lab;
let seen;
before(async () => {
  lab = await startLab({ name: 'node-pg-tx-collect-diagnosis', dbMemory: 192, appMemory: 128 });
  seen = await lab.run('collect-diagnosis/scenes.mjs');
});
after(() => lab?.stop());
const rowsOf = (index) => book.experimentRows(index).map(([, ...rest]) => rest);
const count = (n) => `${n.toLocaleString('en')}개`;

test('표: 이어진 판매처 모두의 기대값과 견줘야 까닭을 찾는다', () => {
  const world = makeWorld();
  assert.deepEqual(waysOf(firstWrong).map((way) => score(way, world).map(count)), rowsOf(0));
  const wrong = world.filter((item) => item.wrong);
  assert.deepEqual([wrong.length, wrong.filter(({ cause }) => cause !== 'late').length, world.filter((item) => !item.wrong && firstWrong(item)).length], [437, 388, 11]);
});

test('표: 같은 까닭의 상품은 신고보다 많다', () => {
  assert.deepEqual(seen.counts.map((row) => row.map(count)), rowsOf(1).map(([, ...rest]) => rest));
  assert.deepEqual([seen.missing, seen.links], [[1], 66]);
});

test('멈춘 동안 품절은 나가고, 다시 켜면 마지막 가격 하나만 나간다', () => {
  assert.deepEqual(seen.paused, [['item3', { soldOut: true }], ['item2', { price: 5000 }]]);
  assert.deepEqual(seen.still, []);
  assert.deepEqual(seen.resumed, [['item1', { price: 18500 }]]);
});

test('원고의 보온병은 나의 변환에서 처음 틀렸다', () => {
  const offers = [{ vendor: 'ga', price: 19200, read: { price: 19200, volume: 500 }, now: 19200 }, { vendor: 'na', price: 20000, read: { price: 18500, volume: 500 }, now: 18500 }];
  const flask = { volume: 500, offers, want: 19200, channel: 19200 };
  assert.deepEqual(firstWrong(flask), ['변환', 'na']);
  assert.equal(firstWrong({ ...flask, offers: [offers[0]] }), null);
});
