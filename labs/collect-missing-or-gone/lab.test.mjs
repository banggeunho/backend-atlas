// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { RULES, play } from './days.mjs';

const book = openChapter('data-collection/11-missing-or-gone');
const { verdictOf } = await book.evaluate('답을 네 가지로 가르기', {}, ['verdictOf']);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-missing', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());
const comma = (n) => n.toLocaleString('en');

test('표: 못 본 것을 품절로도 판매 중으로도 다루지 않는다', () => {
  const rows = Object.keys(RULES).map((rule) => play(rule, verdictOf)).map(({ blocked, wrong }) => [`${comma(blocked)}번`, `${comma(wrong)}번`]);
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
});

test('판매처가 분명히 말한 것만 상태가 된다', () => {
  const item = { id: 1, price: 100, soldOut: false };
  const seen = [null, { status: 200, item }, { status: 200, item: { ...item, soldOut: true } }, { status: 404 }, { status: 410 }, { status: 200, item: {} }, { status: 200 }, { status: 503, item }, { status: 403 },
    { status: 200, item: { ...item, price: null } }, { status: 200, item: { ...item, soldOut: undefined } }].map((answer) => verdictOf(answer, 1));
  assert.equal(verdictOf({ status: 200, item: { ...item, id: 0 } }, 0), 'selling');
  assert.equal(verdictOf({ status: 200, item: { ...item, id: 2 } }, 1), 'unseen');
  assert.deepEqual(seen, ['unseen', 'selling', 'soldOut', 'missing', 'missing', 'unseen', 'unseen', 'unseen', 'unseen', 'unseen', 'unseen']);
});

test('표: 보낸 순서로 견주면 늦게 도착한 옛 답을 버린다', async () => {
  const { orders, ...rest } = await lab.run('collect-missing-or-gone/scenes.mjs');
  const rows = orders.map((price) => `${comma(price)}원, ${price === 22000 ? '맞음' : '틀림'}`);
  assert.deepEqual(rows, book.experimentRows(1).map((row) => row[3]));
  assert.deepEqual(rest, { lateButSelling: 0, expired: 1, twice: 0, back: 1, kept: 22000, raced: 0, tooLate: 'unsure' });
});
