// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { closed, open, scheduled, summarize } from './tests.mjs';

const book = openChapter('capacity/09-load-test-model');
const { fromSent, fromPlan, lag } = await book.evaluate('같은 기록을 두 방법으로 재기', {}, ['fromSent', 'fromPlan', 'lag']);
const cells = ({ count, p50, p99, slow }) => [`${count.toLocaleString('en-US')}건`, `${Math.round(p50)}ms`, `${Math.round(p99).toLocaleString('en-US')}ms`, `${slow}건`];

test('표: 닫힌 방식과 열린 방식', () => {
  const results = [closed({ pause: 0 }), closed(), open({ pause: 0 }), open()];
  assert.deepEqual(book.experimentRows(0).map(([, ...rest]) => rest), results.map(cells));
  assert.equal(results[0].count - results[1].count, 445);
  const [calm, closedPause, , openPause] = results;
  assert.deepEqual([calm.came[1], closedPause.came[1], closedPause.late], [452, 18, [2, 18, 0]]);
  assert.deepEqual([openPause.came[1], openPause.late], [500, [3, 500, 48]]);
  assert.deepEqual(openPause.paused.map((one) => one.toFixed(1)), ['1.4', '5.0']);
  assert.equal(Math.round(calm.count / 60), 91);
});

test('표: 보낸 때와 보내려던 때', () => {
  const calls = scheduled();
  assert.deepEqual(book.experimentRows(1).map(([, ...rest]) => rest), [fromSent, fromPlan].map((take) => cells(summarize(take(calls))).slice(1)));
  assert.ok(lag(calls) > 4 && lag(calls) < 5);
});

test('k6 설정은 자바스크립트로 읽힌다', async () => {
  const { options } = await import(`data:text/javascript,${encodeURIComponent(book.codeOf('k6에서 도착 속도를 정하기'))}`);
  assert.equal(options.scenarios.evening.rate * 3, 2640);
  assert.ok(options.scenarios.evening.maxVUs >= 2640);
  assert.equal(options.scenarios.evening.rate * 0.2, 176);
});
