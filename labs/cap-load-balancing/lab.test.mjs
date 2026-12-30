// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { anyOne, MEAN_WORK, roundRobin, share } from './pick.mjs';

const book = openChapter('capacity/06-load-balancing');
const { least, two } = await book.evaluate('서버를 고르는 두 방법', {}, ['least', 'two']);
const ms = (value) => `${Math.round(value).toLocaleString('en-US')}ms`;

test('표: 고르는 방법마다의 응답', () => {
  const rows = [roundRobin, anyOne, two, least].map((choose) => share(choose)).map(({ p50, p99 }) => [ms(p50), ms(p99)]);
  assert.deepEqual(book.experimentRows(0).map(([, ...cells]) => cells), rows);
  const counts = share(roundRobin).received;
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
  assert.ok(counts.reduce((a, b) => a + b) > 140_000);
});

test('글: 내려받기만으로 서버 다섯 대가 거의 바쁘다', () => {
  const { longs } = share(roundRobin);
  assert.equal(Math.round(longs / 600), 12);
  assert.ok(longs / 600 * 0.4 > 4.5 && longs / 600 * 0.4 < 5);
});

test('표: 정보가 늦을 때', () => {
  const rows = [0, 0.1, 1, 5].map((stale) => [roundRobin, two, least].map((choose) => ms(share(choose, { stale }).p99)));
  assert.deepEqual(book.experimentRows(1).map(([, ...cells]) => cells), rows);
});

test('글과 그림에서 셈한 값', () => {
  assert.ok(Math.abs(MEAN_WORK - (0.95 * 0.01 + 0.05 * 0.4)) < 1e-9);
  const rows = book.figureOf('받은 요청 수가 같은데 왜 한 대만 밀릴까?').rows.map((row) => row.cells.map((cell) => parseFloat(cell.text ?? cell)));
  for (const [count, long, seconds] of rows) assert.equal(seconds, Number(((count - long) * 0.01 + long * 0.4).toFixed(2)));
});
