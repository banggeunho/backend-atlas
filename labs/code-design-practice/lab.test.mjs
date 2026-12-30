// 표를 다시 얻고, 맞는 코드가 네 테스트를 모두 지나는지, 원고의 테스트가 버그를 잡는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { BUGS, CHECKS, fakeDb, fine, load, newOrder, runTests, T1 } from './scenes.mjs';

const book = openChapter('code-structure/15-design-practice');
test('표: 심은 버그를 찾은 테스트', async () => assert.deepEqual(book.experimentRows(0), await T1()));
test('맞는 코드는 네 테스트를 모두 지난다', async () => {
  const code = await load();
  for (const check of CHECKS) assert.ok(await check(code), check.name);
});
test('원고의 테스트: 겹친 취소에서 둘째 줄을 한 번만 돌려준다', async () => {
  const title = '같은 줄을 겹쳐 취소한다';
  assert.equal(await runTests(title, await load()), 1);
  await assert.rejects(runTests(title, await load(BUGS[5][1])), assert.AssertionError);
});
test('원고의 표: 한 줄씩 셋을 취소하면 낸 돈이 모두 돌아온다', async () => {
  const { cancelLines, decide } = await load();
  const db = fakeDb();
  for (const id of [1, 2, 3]) await cancelLines('A1', () => [id], db);
  assert.deepEqual(db.refunds.map((r) => r.amount), [9000, 18000, 7500]);
  assert.ok(fine(db) && db.order.status === 'canceled');
  for (const ids of [[], [1, 1], [9]]) assert.equal(decide(newOrder(), ids).ok, false);
});
test('다시 누른 전체 취소와 상태를 채우지 않은 옛 주문은 거절된다', async () => {
  const { cancelAll } = await load();
  const db = fakeDb();
  assert.equal((await cancelAll('A1', db)).ok, true);
  assert.equal((await cancelAll('A1', db)).ok, false);
  const old = fakeDb();
  for (const line of old.order.lines) delete line.state;
  assert.equal((await cancelAll('A1', old)).ok, false);
});
