// 원고의 한도를 모형의 서버에 두고 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { apart, together } from './model.mjs';

const book = openChapter('reliability/04-bulkhead');
const { makeLimit, within } = await book.evaluate('상대마다 자리 정하기', {}, ['makeLimit', 'within']);
const percent = (rate) => `${(rate * 100).toFixed(1)}%`;

test('표: 추천이 느린 동안의 결제와 추천', () => {
  const seen = [together(), together(1.5), together(1), apart(makeLimit, { pay: 80, recommend: 10 })];
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen.map(({ pay, recommend }) => [percent(pay.slow), percent(recommend.slow)]));
});

test('표: 자리의 수와 멀쩡할 때의 성공률', () => {
  const seen = [5, 10, 15].map((most) => apart(makeLimit, { pay: 20, recommend: most }));
  assert.deepEqual(book.experimentRows(1).map(([, ok]) => ok), seen.map(({ recommend }) => percent(recommend.calm)));
  assert.ok(seen.every(({ pay }) => pay.slow === 1 && pay.calm > 0.999), '결제는 스무 자리면 넉넉하다');
});

test('원고의 코드: 넘으면 바로 답하고, 실패해도 자리를 돌려준다', async () => {
  const limit = makeLimit(1);
  let finish;
  const first = within(limit, () => new Promise((resolve) => { finish = resolve; }), () => 'busy');
  assert.equal(await within(limit, async () => 'ok', () => 'busy'), 'busy');
  finish('done');
  assert.equal(await first, 'done');
  await assert.rejects(within(limit, async () => { throw new Error('실패'); }, () => 'busy'));
  assert.equal(await within(limit, async () => 'ok', () => 'busy'), 'ok');
});
