// PostgreSQL에서 두 표를 다시 얻고, 원고의 SQL과 그림에 적은 시각을 확인한다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open, tables } from '../contract-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('api-contract/04-future-time');
let lab;
let seen;
before(async () => { lab = await open('future'); seen = await tables(lab, 'future-time'); });
after(() => lab?.stop());

test('표: 되풀이하는 상담', () => assert.deepEqual(book.experimentRows(0), seen.T1));
test('표: 없는 시각과 두 번 오는 시각', () => assert.deepEqual(book.experimentRows(1), seen.T2));
test('원고의 SQL: 몇 번 오는지 가른다', () => assert.deepEqual(seen.answers, ['없는 시각', '두 번 오는 시각', '한 번 오는 시각', '한 번 오는 시각']));
test('원고의 SQL: 앞으로의 예약만 약속에 맞춘다', () => assert.deepEqual([seen.missing, seen.fixed], [undefined, [false, true]]));
test('그림: 시계를 바꾸는 밤과 달마다의 결제일', () => {
  assert.deepEqual(seen.nights, [['0:30', '1:30', '3:30'], ['1:30', '1:30', '2:30']]);
  assert.deepEqual(seen.months, ['2-28', '3-28', '3-31', '4-30']);
});
