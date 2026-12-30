// 원고의 표를 PostgreSQL의 논리 복제로 다시 확인한다. 장면마다 컨테이너를 새로 띄운다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { PAIR_SETTINGS } from '../split-common/settings.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/09-online-copy');
const scene = async (name) => {
  const lab = await startLab({ name: 'node-pg-tx-split-copy', settings: PAIR_SETTINGS, lifetime: 90 });
  try { return await lab.run('split-online-copy/scenes.mjs', name); } finally { lab.stop(); }
};

test('표: 서비스가 두 번 쓰면 모두 성공해도 어긋난다', async () => {
  const { failed, stopped, crossed } = await scene('dual');
  assert.equal(failed.code, '57014', '새 DB가 제때 답하지 않았다');
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), [failed, stopped, crossed].map(({ old, fresh }) => [String(old), fresh === null ? '없음' : String(fresh)]));
});

test('본문: 복사하는 동안 고쳐도 논리 복제는 같은 값에 닿는다', async () => {
  const { during, same } = await scene('follow');
  assert.ok(during > 0, '복사하는 동안 쓰기가 있었다');
  assert.equal(same, true);
});

test('표: 논리 복제가 옮기지 않는 것', async () => {
  const seen = await scene('limits');
  const rows = book.experimentRows(1).map(([, result]) => result);
  assert.deepEqual(seen.noKey, ['memo']);
  assert.deepEqual([seen.memoBefore, seen.memoInsert], [true, true], '켜기 전에는 되고, 넣기는 켠 뒤에도 된다');
  assert.equal(rows[0], `옛 DB에서 실패 (${seen.memoAfter})`);
  assert.deepEqual([seen.sequence.old, seen.sequence.rows, rows[1]], [500, 500, `새 DB의 시퀀스는 ${seen.sequence.fresh}`]);
  assert.equal(rows[2], `실패 (${seen.clash})`);
  assert.equal(rows[3], `새 DB의 시퀀스도 ${seen.refreshed}`);
  assert.deepEqual([seen.afterColumn.arrived, rows[4], seen.resumed, rows[5]], [null, '새 DB에 오지 않음', true, '밀린 행이 도착함']);
  assert.deepEqual(seen.slot, [{ name: 'moving', behind: true, kept: true }]);
});

test('카드: 칸으로 골라 내보내면 맞는 행만 가고, 조건의 컬럼은 키에 있어야 한다', async () => {
  assert.deepEqual(await scene('filtered'), { n: 1280, top: 127, changed: 256, loose: '42P10' });
});
