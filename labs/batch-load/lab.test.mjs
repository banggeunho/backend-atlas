// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/09-load');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-load', dbMemory: 320, appMemory: 128, settings: { autovacuum: 'off' } }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-load/scenes.mjs', scene);

test('표: 바뀐 것만 고치면 쓰는 양과 죽은 행이 준다', async () => {
  const found = await run('writes');
  console.log(JSON.stringify(found));
  const rows = book.experimentRows(0).map(([, ...cells]) => cells);
  found.forEach(({ count, dead, mib }, i) => {
    assert.deepEqual([count, dead].map((n) => `${n.toLocaleString('en-US')}개`), rows[i].slice(0, 2));
    const written = Number(rows[i][2].match(/[\d.]+/)[0]);
    assert.ok(Math.abs(mib - written) <= written * 0.15, `${mib} MiB, 원고 ${written}`);
  });
});

test('표: 묵은 날의 상한이 있어야 버려지는 상품이 없다', async () => {
  const found = Object.values(await run('order')).map(({ hot, rest }) => [`${hot}일`, `${rest}일`]);
  console.log(JSON.stringify(found));
  assert.deepEqual(found, book.experimentRows(1).map(([, ...cells]) => cells));
});

test('처리량이 모자라도 오래된 것부터 하면 버려지는 상품이 없다', async () => {
  const { bySales, oldest } = await run('shortage');
  console.log(JSON.stringify({ bySales, oldest }));
  assert.equal(oldest.first, 1);
  assert.ok(bySales.worst >= 19 && oldest.worst <= 4);
});

test('밀린 시간을 모르면 속도를 높이지 않는다', async () => assert.deepEqual(await run('unknown'), [800]));

test('그림: 바쁘면 두 배로 쉬고 한가하면 조금씩 줄인다', async () => {
  const { rows } = book.figureOf('쉬는 시간은 어떻게 바뀔까?');
  assert.deepEqual((await run('pace')).slice(1).map((ms) => `${ms}ms`), rows.map((row) => row.cells[1]));
});
