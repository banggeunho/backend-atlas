// 원고의 문을 그대로 모형에 끼워 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { open } from './model.mjs';

const book = openChapter('traffic/05-waiting-room');
const { makeDoor } = await book.evaluate('빈자리를 세는 문', {}, ['makeDoor']);
const comma = (n) => n.toLocaleString('en');
const people = (n) => `${comma(n)}명`;
const DOORS = [{ perSec: 400 }, { slots: 12_000 }, { slots: 12_000, perSec: 500 }];
const runs = DOORS.flatMap((door) => [false, true].map((slow) => open(makeDoor, { ...door, slow })));

test('표: 속도로 들일 때와 자리로 들일 때', () => {
  const rows = runs.map(({ tired, worst, soldOutAt }) => [people(tired), worst >= 10 ? '10초 넘음' : `${worst.toFixed(1)}초`, `${Math.round(soldOutAt)}초`]);
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(2)), rows);
});

test('그림: 느려진 동안 안에 있던 손님', () => {
  const { rows } = book.figureOf('안쪽이 느려진 동안 몇 명이 안에 있었을까?');
  const numbers = rows.map(({ cells }) => cells.map((cell) => (cell.text ?? cell).split('.')[0]));
  assert.deepEqual(numbers, [30, 60, 90, 120].map((at) => [runs[1], runs[5]].map(({ inside }) => people(inside[at]))));
});

test('표: 자리를 거두는 때', () => {
  const rows = [Infinity, 600, 120, 60, 30, 15].map((idle) => open(makeDoor, { slots: 12_000, perSec: 500, idle, quiet: 0.3 }));
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), rows.map(({ soldOutAt, kicked }) => [`${Math.round(soldOutAt)}초`, people(kicked)]));
});

test('본문: 여유를 둔 자리 9,600개', () => {
  const { tired, soldOutAt } = open(makeDoor, { slots: 9600, perSec: 500, slow: true });
  assert.deepEqual([tired, Math.round(soldOutAt)], [0, 138]);
  assert.match(JSON.stringify(book.chapter), /138초/);
});

test('원고의 문: 빈자리만큼 앞에서부터 들이고, 거둔 자리는 늘려 주지 않는다', () => {
  const door = makeDoor({ slots: 3, perSec: 2, idle: 60 });
  const line = ['a', 'b', 'c', 'd', 'e'];
  assert.deepEqual([door.admit(line, 0), door.admit(line, 1), door.admit(line, 2)], [['a', 'b'], ['c'], []]);
  door.leave('b');
  assert.deepEqual([door.admit(line, 3), line], [['d'], ['e']]);
  assert.deepEqual([door.seen('a', 59), door.seen('c', 61), door.seen('없음', 61)], [true, false, false]);
  assert.deepEqual(door.admit(line, 62), ['e']);
  door.leave('b');
  assert.deepEqual([door.seen('a', 62), door.seen('e', 62)], [true, true]);
});
