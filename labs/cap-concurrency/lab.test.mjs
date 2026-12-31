// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { percentile } from '../cap-common/random.mjs';
import { filledAt, minute, RATE, SEATS } from './slow-call.mjs';

const book = openChapter('capacity/02-concurrency');
const { inside, most, left } = await book.evaluate('필요한 자리와 낼 수 있는 속도', {}, ['inside', 'most', 'left']);
const { full } = await book.evaluate('재어 둔 값으로 자리마다 견주기', {}, ['full']);
const number = (text) => Number(text.replace(/[^0-9.]/g, ''));
const near = (actual, expected, by, what) => assert.ok(Math.abs(actual - expected) <= by, `${what}: ${actual} / ${expected}`);

test('표: 머무는 시간마다의 자리와 줄', () => {
  for (const [hold, need, unlimited, rate, line, wait] of book.experimentRows(0)) {
    const seconds = number(hold);
    const limited = minute(seconds);
    assert.equal(number(need), inside(RATE, seconds));
    assert.equal(number(unlimited), Math.round(minute(seconds, 1e5).inside));
    near(limited.perSecond, number(rate), 5, '끝낸 수');
    near(limited.waiting, number(line), 100, '줄');
    near(limited.lastWait, number(wait), 0.5, '기다림');
    near(limited.waiting, left(RATE, SEATS, seconds), 100, '식의 줄');
    near(limited.perSecond, Math.min(RATE, most(SEATS, seconds)), 5, '식의 처리량');
  }
});

test('상대가 느려질 때 먼저 차는 자리', () => {
  assert.deepEqual([2, 2.9, 4, 6].map((slower) => full(RATE, slower)), [[], [], ['pay'], ['app', 'pay']]);
});

test('글에서 셈한 값', () => {
  assert.equal(inside(RATE, 0.8), 400);
  assert.deepEqual([0.22, 0.014, 0.2, 0.214].map((held) => Math.round(inside(RATE, held))), [110, 7, 100, 107]);
  near(inside(RATE, 0.98 * 0.1 + 0.02 * 3), 79, 0.5, '평균으로 구한 자리');
  assert.equal(percentile([...Array(98).fill(0.1), 3, 3], 99), 3);
  assert.deepEqual([most(300, 0.8), RATE - most(300, 0.8)], [375, 125]);
  assert.deepEqual([10, 100, 1000].map((mean) => Math.round(3 * Math.sqrt(mean))), [9, 30, 95]);
  near(filledAt(2), 1.2, 0.1, '가득 차는 때');
});
