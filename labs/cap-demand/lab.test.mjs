// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { longestWait, ORDERS, orderTimes } from './day.mjs';

const book = openChapter('capacity/01-demand');
const { busiest } = await book.evaluate('가장 바쁜 구간의 초당 건수', {}, ['busiest']);
const { demand, peak } = await book.evaluate('구간의 주문 수를 자리마다의 부하로', {}, ['demand', 'peak']);
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));

test('표: 묶은 길이마다의 최댓값', () => {
  const times = orderTimes();
  assert.equal(times.length, ORDERS);
  const lengths = [86400, 3600, 600, 60, 10, 1];
  book.experimentRows(0).forEach(([, orders, requests, ratio], i) => {
    const rate = busiest(times, lengths[i]);
    assert.equal(orders, `초당 ${rate.toFixed(2)}건`);
    assert.equal(number(requests), Math.round(rate * 40));
    assert.equal(number(ratio), Math.round(rate / (ORDERS / 86400)));
  });
});

test('표: 처리량마다 가장 오래 기다린 시간', () => {
  for (const [rate, , wait] of book.experimentRows(1)) {
    const seconds = longestWait(number(rate));
    const shown = wait.endsWith('분') ? `${Math.round(seconds / 60)}분` : `${seconds >= 10 ? Math.round(seconds) : seconds.toFixed(1)}초`;
    assert.equal(wait, shown);
  }
});

test('배수를 곱한 부하', () => {
  assert.deepEqual([peak.request, peak.query], [879, 2638]);
  assert.equal(demand(1, { visit: 5, page: 4, request: 2, query: 3 }).query, 120);
});

test('글과 그림에서 셈한 값', () => {
  assert.equal((880 - 450) * 60, 25_800);
  assert.equal(Math.round(25_800 / (450 - 200)), 103);
  assert.equal(Math.round(25_800 / 450), 57);
  const rows = book.figureOf('행사 때 가장 바쁜 1분은 얼마일까?').rows.map((row) => row.cells.map((cell) => number(cell.text ?? cell)));
  [0, 1, 2].forEach((i) => {
    const orders = rows[0][i] * 10_000 / 86400 * rows[1][i];
    assert.equal(rows[2][i], Math.round(orders));
    assert.equal(rows[3][i], Math.round(orders * 40));
  });
});
