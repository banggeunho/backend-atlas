// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { seeded } from '../cap-common/random.mjs';
import { guesses, history } from './forecast.mjs';

const book = openChapter('capacity/11-growth-plan');
const { monthsLeft } = await book.evaluate('기록에서 한도에 닿는 달 어림하기', {}, ['monthsLeft']);
const { until, before, after, startIn } = await book.evaluate('고친 효과를 달로 바꾸기', {}, ['until', 'before', 'after', 'startIn']);
const { spread } = await openChapter('capacity/08-headroom').evaluate('영역 하나를 잃어도 버티는 서버 수', {}, ['spread']);
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));

test('표: 기록의 길이와 어림의 폭', () => {
  for (const [months, ...cells] of book.experimentRows(0)) {
    assert.deepEqual(cells, guesses(monthsLeft, number(months)).map((one) => `${one.toFixed(1)}개월`));
  }
  const exact = Array.from({ length: 12 }, (_, i) => 40 * 1.08 ** (i - 11));
  assert.equal(monthsLeft(exact, 70).toFixed(1), '7.3');
  assert.equal(monthsLeft([40, 39, 38], 70), Infinity);
  assert.equal(monthsLeft([80, 75, 71], 70), 0);
  assert.ok([[40], [40, 0, 50]].every((used) => Number.isNaN(monthsLeft(used, 70))));
  const random = seeded(31);
  const near = Array.from({ length: 5000 }, () => monthsLeft(history(random, { months: 12 }), 70)).filter((one) => Math.abs(one - until(40, 70, 0.08)) <= 2);
  assert.equal(near.length, 4901);
});

test('표: 서버 크기와 대수', () => {
  for (const [size, count, sum, lost] of book.experimentRows(1)) {
    const { all } = spread(Math.ceil(100 / number(size)), 3);
    assert.deepEqual([count, sum, lost].map(number), [all, all * number(size), Math.round(100 / all)]);
  }
});

test('그림과 글: 닿는 달', () => {
  for (const { label, cells } of book.figureOf('조금 다른 성장률은 답을 얼마나 바꿀까?').rows) {
    assert.equal(number(cells[0]).toFixed(1), until(40, 70, number(label) / 100).toFixed(1));
  }
  assert.deepEqual([before, after].map((one) => one.toFixed(1)), ['7.3', '11.9']);
  assert.ok(Math.abs(startIn(before, 3, 2) - 2.3) < 0.1);
  assert.equal(Math.round(70 * 1.08 ** 3), 88);
  assert.equal(Math.round(40 * 1.08 ** 5), 59);
  assert.ok(Math.abs(1.08 ** 9 - 2) < 0.01 && Math.abs(1.08 ** 12 - 2.5) < 0.05 && Math.abs(1.2 ** 3 - 1.7) < 0.05);
});

test('그림: 시작할 달은 닿는 달에서 준비와 폭을 뺀 값', () => {
  const months = (text) => (text === '지금' ? 0 : text === '한 달 뒤' ? 1 : text === '두 달 뒤' ? 2 : text === '하루' ? 0 : number(text));
  for (const { cells } of book.figureOf('무엇을 언제 시작해야 할까?').rows) {
    const [reach, work, margin, start] = cells.map((cell) => months(cell.text ?? cell));
    assert.equal(startIn(reach, work, margin), start);
  }
  assert.ok(until(65, 70, 0.06) > 1 && until(65, 70, 0.06) < 1.5);
});
