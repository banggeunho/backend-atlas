// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { line } from './line.mjs';

const book = openChapter('capacity/03-queueing');
const { wait, spreadOf } = await book.evaluate('처리기 하나 앞에서 기다리는 평균 시간', {}, ['wait', 'spreadOf']);
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));
const shown = (ms) => `${ms >= 9.5 ? Math.round(ms) : ms.toFixed(1)}ms`;
const heavy = [70, ...Array(9).fill(30 / 9)];

test('표: 들쭉날쭉함마다의 기다림', () => {
  for (const [busy, ...cells] of book.experimentRows(0)) {
    const rate = number(busy) / 100;
    const even = line(rate, { arrive: 'same', work: 'same' }).mean;
    assert.ok(even < 1e-3);
    const [random, mixed] = [line(rate).mean, line(rate, { work: 'heavy' }).mean];
    assert.deepEqual(cells, ['0ms', shown(random), shown(mixed)]);
    assert.ok(Math.abs(wait(rate, 10) / random - 1) < 0.05, `식 ${wait(rate, 10)} 모형 ${random}`);
    assert.ok(Math.abs(wait(rate, 10, spreadOf(heavy)) / mixed - 1) < 0.05);
  }
});

test('표: 한 줄을 함께 비우는 처리기 수', () => {
  for (const [busy, ...cells] of book.experimentRows(1)) {
    const [one, four, twenty] = [1, 4, 20].map((servers) => line(number(busy) / 100, { servers }));
    assert.deepEqual(cells.slice(0, 3), [one, four, twenty].map((each) => shown(each.mean)));
    assert.deepEqual(cells.slice(3), [one, twenty].map((each) => `${Math.round(each.p99)}ms`));
  }
});

test('글과 그림에서 셈한 값', () => {
  assert.deepEqual([0.5, 0.55, 0.7, 0.77, 0.9, 0.99].map((busy) => Math.round(wait(busy, 10))), [10, 12, 23, 33, 90, 990]);
  assert.ok(Math.abs(spreadOf(heavy) - 4) < 0.01);
  const rare = [500, ...Array(99).fill(500 / 99)]; // 평균 10ms
  assert.equal(Math.round(spreadOf(rare)), 24);
  assert.ok(Math.abs((1 + spreadOf(rare)) / 2 - 12.6) < 0.5);
  assert.deepEqual([20, 40].map((ms) => Math.round(100 * ms / (10 + ms))), [67, 80]);
  assert.ok(Math.abs(wait(0.444, 10, 4) - 20) < 0.1); // 열에 하나가 70ms일 때 평균 20ms가 되는 사용률
  assert.ok(line(0.66).mean < 20.5 && line(0.9, { servers: 4 }).mean < 20 && line(0.97, { servers: 20 }).mean < 20);
});
