// 원고의 코드와 표를 그대로 실행해 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('batch/03-rerun-safe');
const RIGHT = { 가: 30000, 나: 20000, 다: 10000 };
const DOUBLED = { 가: 60000, 나: 40000, 다: 20000 };
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-batch-rerun', dbMemory: 256, appMemory: 128 }); });
after(() => lab?.stop());
const run = (scene) => lab.run('batch-rerun-safe/scenes.mjs', scene);

test('표: 저장 방법마다 다시 실행한 뒤 남는 금액', async () => {
  const found = await run('rerun');
  const cells = ({ day }) => ['가', '나', '다'].map((seller) => String(day[seller] ?? '없음'));
  assert.deepEqual(['add', 'upsert', 'replace'].map((name) => cells(found[name])), book.experimentRows(0).map(([, ...rest]) => rest));
  assert.deepEqual(found.merge, found.replace);
  assert.deepEqual(found.replace.other, { 다: 777 });
});

test('표: 겹치면 제약이 있을 때만 한 번이다', async () => {
  const label = ({ amounts, late }) => {
    if (late === 'ok') { assert.deepEqual(amounts, DOUBLED); return '두 배'; }
    assert.deepEqual([amounts, late], [RIGHT, '23505']);
    return '한 번, 늦은 쪽은 오류';
  };
  const [a, b, c, d] = (await run('overlap')).map(label);
  assert.deepEqual([[a, b], [c, d]], book.experimentRows(1).map(([, ...rest]) => rest));
});

test('도중에 죽으면 한 트랜잭션은 옛 결과, 따로 커밋하면 빈 표다', async () => {
  assert.deepEqual(await run('crash'), { together: RIGHT, committed: { 가: 30000, 나: 20000 }, separate: {} });
});

test('원고의 시험이 통과한다', async () => { assert.equal(await run('twice'), 1); });

test('메일: 정산을 다시 실행해도 보낸 기록이 막고, 사이에서 죽은 한 통만 갈린다', async () => {
  assert.deepEqual(await run('mail'), { after: [2, 1, 1], before: [0, 1, 1], keyed: [1, 1, 1] });
});

test('상품: 옛 값은 버리고, 끝까지 받은 실행만 없어진 것을 내린다', async () => {
  const { price, complete, partial } = await run('products');
  assert.deepEqual([price, complete, partial], [900, ['1', '2', '3', '4', '5'], ['1', '2']]);
  assert.equal(await run('partial'), 4);
  assert.deepEqual(await run('conditionInWhere'), []);
  assert.equal(await run('twiceInOne'), '21000');
});

test('옛 코드가 나중에 돌면 또 더해진다', async () => {
  assert.deepEqual(await run('oldAfterNew'), { doubled: DOUBLED, fixed: RIGHT });
});

test('바꾸는 동안 확정은 기다리고, 확정된 날은 바꾸지 못한다', async () => {
  assert.deepEqual(await run('confirmed'), { open: 1, after: 0 });
});
