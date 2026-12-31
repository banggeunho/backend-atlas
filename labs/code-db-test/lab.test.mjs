// 표를 다시 얻는다. 걸린 시간은 흔들리므로 빠른 차례와 어림한 크기만 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { open, tables } from '../code-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('code-structure/11-db-test');
let lab; let got;
before(async () => { lab = await open('dbtest'); got = await tables(lab, 'db-test'); });
after(() => lab?.stop());

test('표: 가짜와 진짜가 찾은 실수', () => assert.deepEqual(book.experimentRows(0), got.T1));
test('표: 준비에 걸린 시간의 차례와 크기', () => {
  const { rollback, truncate, clone } = got.ms;
  assert.ok(rollback < truncate && truncate < clone, JSON.stringify(got.ms));
  const told = book.experimentRows(1).map((row) => Number.parseFloat(row[1]) * 1000);
  [rollback, truncate, clone].forEach((ms, i) => assert.ok(ms < told[i] * 4 && ms > told[i] / 4, `${ms} / ${told[i]}`));
});
test('되돌리기로 감싼 줄은 남에게 안 보이고, 같은 값은 기다리며, 순번은 건너뛴다', () => {
  assert.deepEqual([got.seen.other, got.seen.waited, got.seen.after, got.seen.next], [0, true, true, '2']);
});
