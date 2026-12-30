// 표는 모형으로, SQL은 PostgreSQL에서 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';
import { sale } from './model.mjs';

const book = openChapter('traffic/13-regions');
const comma = (n) => n.toLocaleString('en');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-surge-regions' }); });
after(() => lab?.stop());

test('표: 재고를 두는 방법과 못 판 재고', async () => {
  const { askFor } = await book.evaluate('상대에게 얼마나 달라고 할지', {}, ['askFor']);
  const rows = [{ home: 'kr' }, {}, { move: askFor }].map((way) => {
    const [usual, broken] = [sale(way), sale({ ...way, cut: [20, 320] })];
    return [`${comma(usual.unsold)}개`, `${comma(usual.missed)}명`, `${comma(usual.crossed)}번`, `${comma(broken.unsold)}개`, `${comma(broken.missed)}명`];
  });
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), rows);
  assert.deepEqual([askFor(300, 9000), askFor(299, 9001), askFor(10, 300), askFor(0, 300)], [0, 4501, 0, 300]);
});

test('SQL: 먼저 빼고, 같은 번호는 한 번만 더하고, 모자라면 옮기지 않는다', async () => {
  assert.deepEqual(await lab.run('surge-regions/scenes.mjs'), {
    steps: [[1000, 1000], [500, 1000], [500, 1500], [500, 1500]], again: '23505', repeated: 0, short: 0, noted: 1, unknown: '23503', kept: 1,
  });
});
