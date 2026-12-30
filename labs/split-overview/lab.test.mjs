// 원고의 표를 PostgreSQL에서 다시 잰 값과 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/00-overview');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-split-first' }); });
after(() => lab.stop());

test('표: 처방마다 듣는 곳이 다르다', async () => {
  const seen = Object.values(await lab.run('split-overview/scenes.mjs'));
  book.experimentRows(0).forEach(([, list, size, writes], i) => {
    assert.ok(Math.abs(parseInt(list, 10) - seen[i].list) <= 2, `${list}: ${seen[i].list}`);
    assert.equal(size, `${(seen[i].bytes / seen[0].bytes).toFixed(1)}배`);
    assert.equal(writes, i === 4 ? '50%' : '100%');
  });
  assert.equal(seen[4].rows * 2, seen[0].rows, '두 대에 절반씩 담긴다');
});

test('본문: 한 해에 20%씩 늘 때 두 해 뒤', () => {
  assert.equal(Math.round(50 * 1.2 ** 2), 72);
});
