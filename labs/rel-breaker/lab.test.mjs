// 원고의 차단기를 모형의 상대에게 돌려 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { judge, outage } from './model.mjs';

const book = openChapter('reliability/03-breaker');
const { makeBreaker } = await book.evaluate('막고 시험하고 다시 푸는 차단기', {}, ['makeBreaker']);
const tens = (n) => `${(Math.round(n / 10) * 10).toLocaleString('en-US')}건`;

test('표: 상대가 멈춘 10분 동안 기다린 요청', () => {
  const seen = [0, 10, 60].map((rest) => outage(makeBreaker, rest));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ waited, refusedAfter }) => [tens(waited), tens(refusedAfter)]));
});

test('표: 적게 보면 잘못 막고 많이 보면 늦다', () => {
  const seen = [5, 10, 20, 50].map((size) => judge(makeBreaker, size));
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), seen.map(({ wrong, calls }) => [`${wrong}번`, `${calls}번`]));
});

const openBreaker = () => {
  let clock = 0;
  const breaker = makeBreaker({ size: 4, limit: 0.5, rest: 10, trials: 3, now: () => clock });
  const late = breaker.enter();
  for (let i = 0; i < 4; i += 1) breaker.leave(breaker.enter(), false);
  return { breaker, late, pass: (seconds) => { clock += seconds; } };
};

test('원고의 코드: 막고, 셋만 시험하고, 모두 성공해야 연다', () => {
  const { breaker, pass } = openBreaker();
  assert.equal(breaker.enter(), null);
  pass(10);
  const tickets = [breaker.enter(), breaker.enter(), breaker.enter()];
  assert.equal(breaker.enter(), null, '넷째는 막는다');
  tickets.forEach((ticket) => breaker.leave(ticket, true));
  assert.notEqual(breaker.enter(), null);
});

test('원고의 코드: 옛 차례의 실패는 시험을 망치지 않는다', () => {
  const { breaker, late, pass } = openBreaker();
  pass(10);
  const tickets = [breaker.enter(), breaker.enter(), breaker.enter()];
  breaker.leave(late, false);
  tickets.forEach((ticket) => breaker.leave(ticket, true));
  assert.notEqual(breaker.enter(), null);
});

test('원고의 코드: 시험에서 하나라도 실패하면 다시 막는다', () => {
  const { breaker, pass } = openBreaker();
  pass(10);
  breaker.leave(breaker.enter(), false);
  assert.equal(breaker.enter(), null);
});

test('원고의 코드: 취소한 시험은 세지 않고 자리만 돌려준다', () => {
  const { breaker, pass } = openBreaker();
  pass(10);
  breaker.leave(breaker.enter(), null);
  const tickets = [breaker.enter(), breaker.enter(), breaker.enter()];
  assert.ok(tickets.every((ticket) => ticket !== null));
  tickets.forEach((ticket) => breaker.leave(ticket, true));
  assert.notEqual(breaker.enter(), null);
});
