// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { surge } from './surge.mjs';

const book = openChapter('capacity/08-headroom');
const { spread } = await book.evaluate('영역 하나를 잃어도 버티는 서버 수', {}, ['spread']);
const { backlog } = await book.evaluate('쌓이는 양과 비우는 시간', {}, ['backlog']);
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));
const COMES = 1200;
const incoming = (now) => (now < 600 ? COMES : 600);
const settings = ([change, delay]) => {
  const [before, after] = change.split('→').map(number);
  return { before, after, delay: number(delay) };
};
const play = ({ before, after, delay }, more) =>
  surge({ incoming, capacity: (now) => (now < delay ? before : after), seconds: 1200, patience: 5, ...more });

test('표: 늘어나는 동안 쌓인 줄', () => {
  for (const row of book.experimentRows(0)) {
    const setting = settings(row);
    const [line, longest, cleared, wasted] = row.slice(2);
    const result = play(setting);
    assert.deepEqual([result.peak, result.longest, result.wasted], [line, longest, wasted].map(number));
    const { piled, drain, longest: wait } = backlog({ comes: COMES, ...setting });
    assert.equal(piled, result.peak);
    if (!piled) continue;
    assert.equal(number(cleared), result.cleared + 1); // 그 초가 끝날 때 빈다
    assert.equal(number(cleared), setting.delay + drain);
    assert.equal(wait, result.longest);
  }
});

test('표: 오래된 요청을 버릴 때', () => {
  for (const row of book.experimentRows(1)) {
    const [keep, drop, cleared] = row.slice(2).map(number);
    const dropped = play(settings(row), { drop: true });
    assert.deepEqual([play(settings(row)).useful, dropped.useful, dropped.cleared + 1], [keep, drop, cleared]);
  }
});

test('그림: 영역 수마다의 서버', () => {
  const rows = book.figureOf('영역을 몇 곳에 나누면 얼마나 더 필요할까?').rows;
  for (const { label, cells } of rows) {
    const { each, all, usual } = spread(12, number(label));
    assert.deepEqual(cells.map((cell) => number(cell.text ?? cell)), [each, all, Math.round(usual * 100)]);
  }
});

test('그림: 겹쳐도 버틸 때 띄워 둘 대수', () => {
  const rows = book.figureOf('무엇이 겹쳐도 버틸까?').rows.map(({ cells }) => cells.map((cell) => number(cell.text ?? cell)));
  const surged = Math.ceil(12 * 1.3);
  assert.deepEqual(rows, [[12, spread(12, 3).all], [surged, 18], [12 + 2, spread(12 + 2, 3).all], [surged, spread(surged, 3).all]]);
  assert.ok(surged <= 18);
});

test('코드: 쌓인 것이 없으면 모두 0', () => {
  assert.deepEqual(backlog({ comes: 1200, before: 1200, after: 1200, delay: 90 }), { piled: 0, drain: 0, longest: 0 });
  assert.equal(backlog({ comes: 1200, before: 800, after: 1200, delay: 90 }).drain, Infinity);
});
