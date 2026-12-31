// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-collection/07-raw-storage');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-raw', dbMemory: 192, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('collect-raw-storage/scenes.mjs', scene);
const have = (n) => (n ? '있음' : '없음');

test('표: 원문을 먼저 올리면 원문 없는 기록이 남지 않는다', async () => {
  const [first, second, third] = await run('orders');
  const rows = [
    [have(first.log), have(first.files), `${first.broken}건`],
    [have(second.log), have(second.files), `${second.broken}건`],
    [have(third.log), `${third.files}개`, `${third.broken}건`],
  ];
  assert.deepEqual(rows, book.experimentRows(0).map(([, ...rest]) => rest));
  assert.deepEqual(await run('again'), { files: 1, broken: 0 });
});

test('표: 지운다고 먼저 적으면 새 기록의 원문이 남는다', async () => {
  const { plain, beforeMark, afterMark, sameMoment, lateRecord, stoppedCleaner, recordFirst } = await run('races');
  assert.deepEqual([plain, beforeMark.has, afterMark.has].map(have), book.experimentRows(1).map((row) => row[2]));
  assert.deepEqual([beforeMark.marked, afterMark.waited, sameMoment], [0, true, 0]);
  assert.deepEqual([lateRecord, stoppedCleaner, recordFirst], [{ kept: false, has: true }, { again: 1, late: 0 }, 0]);
});

test('jsonb는 겹친 키와 순서를 남기지 않는다', async () => {
  const { same, jsonb, html } = await run('kinds');
  assert.deepEqual([same, html], [true, false]);
  assert.equal(book.figureOf('같은 답을 넣고 꺼내면 무엇이 달라질까?').rows[2].cells[0].text, jsonb);
});
