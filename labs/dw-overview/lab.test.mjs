import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './scenes.mjs';

test('표: 같은 주문으로 낸 매출 넷', { timeout: 60_000 }, async () => {
  const rows = await T1();
  assert.deepEqual(openChapter('warehouse/00-overview').experimentRows(0), rows);
  assert.equal(new Set(rows.map((row) => row[3])).size, 4);
});
