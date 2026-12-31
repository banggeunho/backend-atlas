// 표를 다시 얻고, 원고의 테스트가 맞는 처리에서 통과하고 버그에서 실패하는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { BUGS, feed, good, INPUTS, passes, runTests, T1 } from './scenes.mjs';

const book = openChapter('code-structure/13-message-test');
test('표: 심은 버그가 걸린 입력', async () => assert.deepEqual(book.experimentRows(0), await T1()));
test('맞는 처리는 모든 입력에서 통과한다', async () => {
  const receive = await good();
  for (const input of INPUTS) assert.ok(await passes(receive, input), input[0]);
});
test('원고의 테스트: 두 번 넣어도 알림은 하나', async () => {
  assert.equal(await runTests('같은 소식을 두 번 넣는다', { receive: await good() }), 1);
  await assert.rejects(runTests('같은 소식을 두 번 넣는다', { receive: await BUGS[0][1]() }), assert.AssertionError);
});
test('가짜 Kafka는 던지면 같은 자리를 다시 주고, 끝없이 돌지 않는다', async () => {
  const seen = [];
  assert.equal(await feed(async (raw) => { seen.push(raw); if (seen.length === 1) throw new Error(); }, ['a', 'b']), 2);
  assert.deepEqual(seen, ['a', 'a', 'b']);
  assert.equal(await feed(async () => { throw new Error(); }, ['a', 'b']), 0);
});
