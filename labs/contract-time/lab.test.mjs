// PostgreSQL에서 두 표를 다시 얻고, 원고의 쿼리와 시각을 읽는 코드를 확인한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open, tables } from '../contract-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('api-contract/03-time');
let lab;
let seen;
before(async () => { lab = await open('time'); seen = await tables(lab, 'time'); });
after(() => lab?.stop());

test('표: 두 형에 남은 값', () => assert.deepEqual(book.experimentRows(0), seen.T1));
test('표: 하루를 자르는 자리', () => assert.deepEqual(book.experimentRows(1), seen.T2));
test('그림: timestamp를 읽는 프로그램의 시간대', () => assert.deepEqual(seen.readAs, ['2026-12-30T14:30:00.000Z', '2026-12-30T05:30:00.000Z']));

test('원고의 쿼리: 서울의 31일과 같은 수를 세고 인덱스를 쓴다', () => {
  assert.deepEqual(seen.day, { orders: 1600, amount: '16000000' });
  assert.match(seen.plan, /orders_at/);
});

test('원고의 코드: 시간대가 없거나 달력에 없는 시각은 거절한다', async () => {
  const { readMoment } = await book.evaluate('시간대가 있는 시각만 받기', { Error }, ['readMoment']);
  assert.equal(readMoment('2026-12-31T00:10:00+09:00').toISOString(), '2026-12-30T15:10:00.000Z');
  assert.equal(readMoment('2028-02-29T00:00:00Z').toISOString(), '2028-02-29T00:00:00.000Z');
  for (const bad of ['2026-12-31', '2026-12-31T00:10:00', '2026-02-30T00:00:00Z', '2026-13-01T00:00:00Z', '2026-12-31T25:00:00Z', '2026-12T10:00Z', '2026T10:00Z', '어제', 'Dec 31 2026 10:00+09:00']) assert.throws(() => readMoment(bad), /시간대/);
});
