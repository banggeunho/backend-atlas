// 원고의 SQL을 그대로 실행해 표와 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('reliability/09-bulk-fix');
const comma = (n) => n.toLocaleString('en-US');
const scene = (name) => lab.run('rel-bulk-fix/scenes.mjs', name);
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-rel-fix' }); });
after(() => lab.stop());

test('표: 잘못마다 드러나는 곳', async () => {
  const seen = Object.values(await scene('guards'));
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ n, odd, skipped }) => [n, odd, skipped].map(comma)));
  assert.ok(seen.every(({ n, batches }) => batches === n / 500), '한 번에 500줄씩 쓴다');
});

test('표: 되돌리는 방법과 잃는 것', async () => {
  const seen = Object.values(await scene('undo'));
  assert.deepEqual(book.experimentRows(1).map((row) => row.slice(1)), seen.map(({ zero, edits, fresh }) => [zero, edits, fresh].map(comma)));
  assert.equal(seen.at(-1).wrong, 0, '나머지는 모두 옛 가격');
});

test('본문: 같은 값으로 다시 정한 상품과 대상에서 빠진 상품을 건드리지 않는다', async () => {
  const { written, twice, undone, kept } = await scene('again');
  assert.deepEqual(written, { applied: 9_999, skipped: 1 });
  assert.equal(twice, 0);
  assert.deepEqual(undone, { undone: 9_998, kept: 1, skipped: 1 });
  assert.ok(kept);
});

test('본문: 90 / 100은 0이다', () => {
  assert.equal(lab.sql('SELECT 10000 * (90 / 100), 10000 * 90 / 100'), '0|9000');
});
