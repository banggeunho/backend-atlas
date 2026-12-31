// 원고의 코드를 모형에 끼워 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { day, LEVELS } from './model.mjs';

const book = openChapter('traffic/14-control');
const { nextLevel } = await book.evaluate('문을 얼마나 열지 정하기', {}, ['nextLevel']);
const comma = (n) => n.toLocaleString('en');

test('표: 문을 움직이는 방법과 기다림', () => {
  const ways = [(level) => level, (_, { t }) => (t >= 240 && t < 600 ? 0 : 3), (_, { wait }) => (wait > 3 ? 0 : 3), nextLevel];
  const days = ways.map((way) => day(way));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), days.map(({ longest, over, done }) => [`${comma(Math.round(longest))}초`, `${comma(over)}초`, `${comma(done)}건`]));
  assert.ok(days[0].done - days[1].done > 80_000);
  assert.ok(days[2].changes >= 6, '한 숫자로 여닫으면 떨린다');
  assert.deepEqual(LEVELS, [0, 40, 200, 390]);
  assert.equal(days[0].queue, 51_600);
});

test('본문: 느려지면 10초 안에 닫히고, 세 번 닫힌 뒤, 나은 지 25초 만에 모두 열린다', () => {
  const closed = [];
  const opened = [];
  day((level, now) => {
    const next = nextLevel(level, now);
    if (next === 0 && level > 0) closed.push(now.t);
    if (next === 3 && level < 3) opened.push(now.t);
    return next;
  });
  assert.ok(closed[0] - 60 < 10, `${closed[0] - 60}초 뒤에 닫힘`);
  assert.deepEqual([closed.length, opened.at(-1) - 240], [3, 25]);
});

test('원고의 코드: 숫자가 끊기면 더 열지 않고, 오래 끊기면 한 칸씩 닫는다', () => {
  const quiet = { wait: 0, calm: 60 };
  assert.deepEqual([5, 11, 61].map((age) => nextLevel(2, { ...quiet, age })), [3, 2, 1]);
  assert.equal(nextLevel(0, { ...quiet, age: 61 }), 0);
});

test('원고의 코드: 못 읽거나 옛 값이면 마지막 값을 쓴다', async () => {
  const { makeSwitch } = await book.evaluate('못 읽어도 마지막 값을 쓰는 스위치', {}, ['makeSwitch']);
  const answers = [{ version: 2, level: 0 }, new Error('읽지 못함'), { version: 1, level: 3 }, { version: 3, level: 1 }];
  const door = makeSwitch(async () => { const next = answers.shift(); if (next instanceof Error) throw next; return next; }, { version: 0, level: 0 });
  const seen = [door.now().level];
  for (let i = 0; i < 4; i += 1) { await door.refresh(); seen.push(door.now().level); }
  assert.deepEqual(seen, [0, 0, 0, 0, 1]);
});
