// 원고의 표와 셈을 모형으로 다시 낸다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { cardRows } from '../rel-common/cards.mjs';
import { MONTHLY, downMinutes, failedIn, falseAlarms, shapeMean } from './model.mjs';

const book = openChapter('reliability/06-slo');
const { budgetOf, nextWork } = await book.evaluate('남은 예산으로 할 일 정하기', {}, ['budgetOf', 'nextWork']);
const percent = (rate, digits = 0) => `${(rate * 100).toFixed(digits)}%`;
const minutes = (all) => (all >= 60 ? `${Math.floor(all / 60)}시간 ${all % 60}분` : `${all}분`);

test('표: 새벽과 밤의 10분', () => {
  assert.ok(Math.abs(shapeMean - 1) < 1e-9);
  const seen = [4, 21].map((hour) => failedIn(hour, 10));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map((bad) => [percent(10 / 43.2), `${bad.toLocaleString('en-US')}번`, percent(budgetOf(10, MONTHLY, bad).used)]));
  assert.equal(Math.round(seen[1] / seen[0]), 22);
});

test('표: 요청이 적으면 멀쩡해도 어긴다', () => {
  const seen = [3_000, 10_000, 30_000].map((all) => falseAlarms(all, (total, bad) => budgetOf(10, total, bad).used > 1));
  assert.deepEqual(book.experimentRows(1).map((row) => row[2]), seen.map((rate) => percent(rate, 1)));
  assert.equal(Math.round(1 / seen[0]), 16);
  assert.equal(Math.round(seen[2] * 20_000), 4);
});

test('그림: 9의 개수와 꼭 필요한 상대의 수', () => {
  const month = 30 * 24 * 60;
  const nines = book.figureOf('9를 하나 더 붙이면 무엇이 달라질까?').rows ?? book.figureOf('9를 하나 더 붙이면 무엇이 달라질까?').diagram.rows;
  const allowed = [0.01, 0.001, 0.0001].map((bad) => minutes(Math.round(month * bad)));
  assert.deepEqual(nines.slice(0, 3).map(({ cells }) => cells[0]), allowed);
  assert.equal(nines[3].cells[0], `${Math.round(month * 60 * 0.00001)}초`);
  const places = JSON.stringify(book.chapter);
  for (const count of [1, 5, 10]) assert.ok(places.includes(minutes(downMinutes(count, 43))), String(count));
  assert.deepEqual([5, 10].map((count) => percent(0.999 ** count, 1)), ['99.5%', '99.0%']);
});

test('원고의 코드: 남은 예산과 할 일', () => {
  const work = (total, bad, outage = false) => nextWork(outage, budgetOf(10, total, bad));
  assert.equal(work(MONTHLY, 1_000), 'ship');
  assert.equal(work(MONTHLY, 14_999), 'ship');
  assert.equal(work(MONTHLY, 15_000), 'careful');
  assert.equal(work(MONTHLY, 29_999), 'careful');
  assert.equal(work(MONTHLY, 30_000), 'fix-only');
  assert.equal(work(3_000, 4), 'too-few');
  assert.equal(work(3_000, 3_000, true), 'respond');
  assert.equal(cardRows(book, '계약의 숫자와 안에서 쓰는 숫자는 다릅니다')[1][0], '15만 번');
});
