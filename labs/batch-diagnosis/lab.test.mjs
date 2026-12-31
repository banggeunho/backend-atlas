// 원고의 조회와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/17-diagnosis');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-diagnosis', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-diagnosis/scenes.mjs', scene);

const STATUS = { running: '도는 중', failed: '실패', rejected: '검사 실패', done: '성공' };
const cells = ([row]) => (row
  ? [STATUS[row.status], row.hours === 0 ? '방금' : `${row.hours}시간 전`, `${row.done} / ${row.chunks}`, row.published === row.run_no ? '됨' : '안 됨']
  : ['줄이 없음', '-', '-', '-']);

test('표: 같은 신고의 까닭 일곱이 조회 하나에서 모두 다르게 보인다', async () => {
  const found = (await run('look')).map(cells);
  assert.deepEqual(found, book.experimentRows(0).map(([, ...rest]) => rest));
  assert.equal(new Set(found.map(String)).size, 7);
});

test('빠짐과 겹침이 합계에서 가려져도 판매자마다 견주면 드러난다', async () => {
  assert.deepEqual(await run('offset'), ['s0', 's1']);
});

test('수수료율이 빈 주문은 금액이 맞아 보여도 드러난다', async () => {
  assert.deepEqual(await run('noRate'), ['s2']);
});

test('표: 까닭을 고치고 이어서 해야 묶음 하나로 끝난다', async () => {
  const rows = await run('again');
  assert.deepEqual(rows.map(({ tried, published }) => [`${tried}개`, published ? '나옴' : '안 나옴']), book.experimentRows(1).map(([, ...rest]) => rest));
  assert.deepEqual(rows[3].found, [[7, 7500]]);
  assert.deepEqual(rows[3].held, [{ seller_id: 's2', amount: 10 }]);
  assert.deepEqual(rows[3].paid, [['s0', 22500], ['s1', 22500], ['s3', 22500]]);
});
