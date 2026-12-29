// 원고의 SQL과 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('distributed-transactions/03-two-phase-commit');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-dtx-2pc', dbMemory: 256, appMemory: 128, settings: { max_prepared_transactions: 10 } }); });
after(() => lab?.stop());
const run = (scene) => lab.run('dtx-two-phase-commit/scenes.mjs', scene);

const SIDE = { prepared: '준비됨', none: '바뀐 것 없음', committed: '확정됨' };
test('표: 결정 기록이 있으면 확정하고 없으면 되돌린다', async () => {
  const rows = await run('stops');
  assert.deepEqual(rows.map(({ stopped, verdict }) => [SIDE[stopped.order], SIDE[stopped.stock], stopped.decision ?? '없음', verdict === 'commit' ? '둘 다 확정' : '둘 다 되돌림']),
    book.experimentRows(0).map(([, ...rest]) => rest));
  rows.forEach(({ verdict, after: { order, stock } }) => assert.deepEqual([order, stock], verdict === 'commit' ? ['committed', 'committed'] : ['none', 'none']));
});

test('표: 조정자가 없으면 DB를 다시 시작해도 그 행을 고치지 못한다', async () => {
  await run('leave');
  const first = await run('others');
  // 체크포인터를 강제로 끝내면 PostgreSQL이 스스로 다시 시작해 복구한다.
  const pid = lab.sql(`SELECT pid FROM pg_stat_activity WHERE backend_type = 'checkpointer'`);
  lab.inDb('kill', '-9', pid);
  await sleep(1000);
  for (let i = 0; i < 50; i += 1) { try { lab.sql('SELECT 1'); break; } catch { await sleep(200); } }
  const again = await run('others');
  const cell = (ok) => (ok ? '됨' : '0.5초 안에 락을 얻지 못함');
  assert.deepEqual([[cell(first.sameRow === 'ok')], [`됨. 바뀌기 전의 값 ${first.read}개`], [cell(first.otherRow)], [cell(again.sameRow === 'ok')]], book.experimentRows(1).map(([, ...rest]) => rest));
  assert.deepEqual([first.sameRow, again.sameRow], ['55P03', '55P03']);
  assert.deepEqual(first.holders.filter((holder) => holder !== first.pid), [null]);
  assert.deepEqual(await run('finish'), { verdict: 'abort', ok: true });
});

test('품절이면 재고는 0에 머물고 주문도 되돌린다', async () => {
  assert.deepEqual(await run('soldOut'), { verdict: 'abort', stock: 0, orders: 0, left: 0 });
});

test('두 확정 사이에는 한쪽만 바뀐 것이 보인다', async () => {
  assert.deepEqual(await run('between'), { order: 1, stock: 10 });
});

test('복구가 먼저 되돌리기로 정하면 느린 조정자도 따른다', async () => {
  assert.deepEqual(await run('race'), { verdicts: ['abort', 'abort'], again: false, after: { order: 'none', stock: 'none', decision: 'abort' } });
});

test('두 DB에 걸친 데드락은 어느 DB도 끊지 않는다', async () => {
  assert.deepEqual(await run('crossed'), [true, true]);
});
