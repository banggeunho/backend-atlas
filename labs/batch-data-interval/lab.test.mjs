// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/01-data-interval');
const times = (n) => `${n}번`;
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-interval', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-data-interval/scenes.mjs', scene);

test('표: 늦게 다시 실행하면 앞이 빠지고 뒤가 겹친다', async () => {
  const found = await run('rerun');
  assert.deepEqual(found.map(([id, ...counts]) => [id, ...counts.map(times)]), book.experimentRows(0).map(([id, , ...cells]) => [id, ...cells]));
  assert.deepEqual(await run('ontime'), [['A', 'B'], ['C', 'D']]);
});

test('표: 끝을 빼야 자정의 주문이 한 번만 들어간다', async () => {
  const found = await run('edges');
  assert.deepEqual(found.map((row) => row.map(times)), book.experimentRows(1).map(([, ...cells]) => cells));
});

test('날짜만 적으면 연결의 시간대를 따르고, 시각으로 바꾼 구간은 같다', async () => {
  const { seoul, utc, newYork } = await run('timezone');
  assert.deepEqual([seoul.found, utc.found, newYork], [1, 0, 25]);
  assert.deepEqual(seoul.day, utc.day);
  assert.deepEqual(seoul.day, { from: '2026-12-27T15:00:00.000Z', to: '2026-12-28T15:00:00.000Z' });
});

test('자정 뒤에 커밋한 결제는 그 사이의 정산에 보이지 않는다', async () => {
  assert.deepEqual(await run('lateCommit'), { before: [], after: ['late'] });
});

test('now()는 트랜잭션마다 다르고 안에서는 같다', async () => {
  assert.deepEqual(await run('nowInTransaction'), { sameInside: true, sameAcross: false });
});

test('바꾸는 날은 이어 붙이는 구간을 두어야 모든 주문이 한 번이다', async () => {
  assert.deepEqual(await run('switchover'), { plain: [1, 2, 1], redone: [2, 1, 1], joined: [1, 1, 1] });
});

test('취소를 별도의 행으로 남기면 같은 구간의 금액이 그대로다', async () => {
  assert.deepEqual(await run('canceled'), { overwritten: [2000, 1000], appended: [2000, 2000] });
});
