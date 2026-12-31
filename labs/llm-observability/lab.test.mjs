// 모형을 다시 돌리고, 원고의 기록과 알림 코드를 같은 값으로 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { over, T1 } from './scenes.mjs';

const book = openChapter('llm/10-observability');

test('표: 신호마다 알아챈 날', () => assert.deepEqual(book.experimentRows(0), T1()));

test('원고의 코드: 요약에 보낸 글과 받은 글이 없다', async () => {
  const { summary } = await book.evaluate('호출 하나의 기록', {}, ['summary']);
  const row = summary({ traceId: 't1', feature: '답변', promptVersion: 'p7', model: 'm', pieces: [{ id: 'a#1', text: '비밀 조각' }], used: { input: 10, kept: 5, output: 3 }, startAt: 100, firstAt: 400, endAt: 900, stop: 'end', checks: { quote: true, phone: '비밀 번호가 있음' }, usedModel: 'm-1', answerId: 'a1', prompt: '비밀 글', reply: '비밀 답' });
  assert.ok(!JSON.stringify(row).includes('비밀'));
  assert.deepEqual([row.asked, row.model, row.checks], ['m', 'm-1', { quote: true, phone: false }]);
  assert.deepEqual([row.prompt, row.firstMs, row.totalMs, row.pieces[0]], ['p7', 300, 800, 'a#1']);
});

test('원고의 코드: 첫 글자 전에 끊긴 호출도 적고, 모르는 값은 비워 둔다', async () => {
  const { summary } = await book.evaluate('호출 하나의 기록', {}, ['summary']);
  const row = summary({ traceId: 't2', answerId: 'a2', model: 'm', pieces: [], startAt: 100, endAt: 900, stop: 'cut' });
  assert.deepEqual([row.firstMs, row.totalMs, row.input, row.model, row.stop], [null, 800, null, null, 'cut']);
});

test('원고의 코드: 표와 같은 기준으로 알리고, 적으면 알리지 않는다', async () => {
  const { line, tooMany } = await book.evaluate('우연한 폭을 벗어났나', {}, ['line', 'tooMany']);
  for (const [hits, count, usual] of [[4, 30, 0.04], [5, 30, 0.04], [16, 200, 0.04], [17, 200, 0.04], [440, 5000, 0.07]]) {
    assert.equal(tooMany(hits, count, usual), over(hits, count, usual));
  }
  assert.equal(tooMany(10, 10, 0.04), false);
  for (const [count, told] of [[30, '14.7%'], [200, '8.2%']]) {
    assert.equal(`${(line(0.04, count) * 100).toFixed(1)}%`, told);
    assert.ok(book.text.includes(told));
  }
});
