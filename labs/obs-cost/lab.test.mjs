// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { LOGS, makeDay, makeMonth } from './amounts.mjs';

const book = openChapter('observability/11-cost');
const comma = (n) => n.toLocaleString('en');
const combinations = (list, keys) => new Set(list.map((one) => keys.map((key) => one[key]).join('|'))).size;

test('표: 이름표를 더할 때마다의 지표 수', () => {
  const day = makeDay(1_000_000);
  const keys = ['route', 'status', 'server', 'version', 'member'];
  const counts = [2, 3, 4, 5].map((n) => combinations(day, keys.slice(0, n)));
  counts.push(combinations(makeMonth(1_000_000), keys.slice(0, 3)));
  assert.deepEqual(book.experimentRows(0).map(([, count]) => count), counts.map((n) => `${comma(n)}개`));
});

test('회원 번호까지 나누면 조합마다 평균 1.2건이다', () => {
  assert.equal((1_000_000 / Number(book.experimentRows(0)[3][1].replace(/\D/g, ''))).toFixed(1), '1.2');
});

test('표: 요청 하나의 로그 크기와 하루의 양', () => {
  const rows = Object.values(LOGS).map((text) => {
    const bytes = Buffer.byteLength(text);
    return [`${text.trimEnd().split('\n').length}줄`, `${comma(bytes)}바이트`, `${Math.round((bytes * 2000 * 86_400) / 1e9)}GB`];
  });
  assert.deepEqual(book.experimentRows(1).map(([, ...rest]) => rest), rows);
});

test('이름표는 정한 값으로만 나온다', async () => {
  const { labelsOf } = await book.evaluate('이름표를 정한 값으로만', {}, ['labelsOf']);
  assert.deepEqual(labelsOf({ route: '/orders/:id', method: 'GET', status: 404 }), { route: '/orders/:id', method: 'GET', status: '4xx' });
  assert.deepEqual([undefined, 999, 0].map((status) => labelsOf({ status }).status), ['other', 'other', 'other']);
  assert.deepEqual(labelsOf({ route: '/orders/4127', method: 'BREW', status: 503 }), { route: 'other', method: 'other', status: '5xx' });
});

test('같은 줄은 한 번만 쓰고, 다시 오지 않아도 건너뛴 수를 남긴다', async () => {
  const lines = [];
  const { makeQuiet } = await book.evaluate('같은 줄은 세어서 한 번만', {}, ['makeQuiet']);
  const { quiet, flush } = makeQuiet((line) => lines.push(line));
  for (let i = 0; i < 6; i += 1) quiet('DB_CLOSED', { errorCode: 'DB_CLOSED' });
  quiet('COUPON_TIMEOUT', { errorCode: 'COUPON_TIMEOUT' });
  flush();
  flush();
  quiet('DB_CLOSED', { errorCode: 'DB_CLOSED' });
  assert.deepEqual(lines, [{ errorCode: 'DB_CLOSED' }, { errorCode: 'COUPON_TIMEOUT' }, { errorCode: 'DB_CLOSED', skipped: 5 }, { errorCode: 'DB_CLOSED' }]);
});
