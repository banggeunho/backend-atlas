import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { withSource } from '../flow-common/pg.mjs';
import * as scenes from './scenes.mjs';

const book = openChapter('system-design/03-ledger');

test('표 1: 고장마다 잔액 칸과 움직임의 표', { timeout: 180_000 }, async () => {
  assert.deepEqual(book.experimentRows(0), await scenes.T1());
});
test('여섯 요청이 400점씩 함께 써도 두 번만 나가고 두 표가 같다', { timeout: 180_000 }, async () => {
  assert.deepEqual(await scenes.spendTogether(), { sum: 200, balance: 200 });
});
test('두 번째 적립은 줄을 적지 않으므로 그때 잔액을 더하면 어긋난다', { timeout: 180_000 }, () => withSource(async (db) => {
  db.run(book.codeOf('포인트의 움직임을 적는 표'));
  const write = () => db.rows(book.codeOf('움직임 하나 적기').replace('$1', "'review-9'").replace('$2', 7).replace('$3', 200).replace(/;\s*$/, ' RETURNING key')).length;
  assert.deepEqual([write(), write()], [1, 0]);
}));
