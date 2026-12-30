// 원고의 재시도 코드를 모형의 상대에게 돌려 표와 견준다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seeded } from '../cap-common/random.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { crowd, judge } from './model.mjs';

const book = openChapter('reliability/02-retry');
const { makeBudget } = await book.evaluate('재시도 예산 세기', {}, ['makeBudget']);
const { callWithRetry } = await book.evaluate('예산 안에서 다시 하기', {}, ['callWithRetry']);
const POLICIES = [
  () => ({ tries: 1 }),
  () => ({ tries: 3 }),
  () => ({ tries: 3, budget: makeBudget({ ratio: 0.1, most: 10 }) }),
  () => ({ tries: 3, budget: makeBudget({ ratio: 0.2, most: 10 }) }),
];
const percent = (rate) => `${(rate * 100).toFixed(1)}%`;

test('표: 정책마다 성공률과 상대가 받는 양', async () => {
  const seen = [];
  for (const policy of POLICIES) {
    const [some, all] = [await judge(callWithRetry, { failRate: 0.1, ...policy() }), await judge(callWithRetry, { failRate: 1, ...policy() })];
    seen.push([percent(some.ok), `${some.load.toFixed(2)}배`, `${all.load.toFixed(2)}배`]);
  }
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), seen);
});

test('본문: 절반이 실패할 때의 성공률과 짐', async () => {
  const [three, budget] = [await judge(callWithRetry, { failRate: 0.5, ...POLICIES[1]() }), await judge(callWithRetry, { failRate: 0.5, ...POLICIES[3]() })];
  assert.deepEqual([percent(three.ok), percent(budget.ok), three.load.toFixed(2)], ['87.5%', '60.2%', '1.75']);
});

test('표: 흩으면 가장 붐빈 0.1초가 줄어든다', async () => {
  const seen = [await crowd(callWithRetry, () => 1), await crowd(callWithRetry, seeded(4))];
  assert.deepEqual(book.experimentRows(1).map(([, most]) => most), seen.map((most) => `${most.toLocaleString('en-US')}건`));
});

test('원고의 코드: 다시 할 수 없는 오류는 한 번만 보낸다', async () => {
  let sent = 0;
  const options = { budget: makeBudget({ ratio: 1, most: 9 }), tries: 3, canRetry: () => false, sleep: async () => {}, random: () => 0 };
  await assert.rejects(callWithRetry(async () => { sent += 1; throw new Error('404'); }, options), /404/);
  assert.equal(sent, 1);
});

test('원고의 코드: 알려 준 시간만큼 쉬고, 기한을 넘길 재시도는 하지 않는다', async () => {
  const visit = async (left) => {
    const waits = [];
    const send = async (n) => { if (n === 1) throw Object.assign(new Error('503'), { retryAfter: 1000 }); return 'ok'; };
    const result = await callWithRetry(send, { budget: makeBudget({ ratio: 1, most: 9 }), tries: 3, canRetry: () => true, sleep: async (ms) => { waits.push(ms); }, random: () => 0.5, left: () => left })
      .catch((error) => error.message);
    return [result, waits];
  };
  assert.deepEqual(await visit(3000), ['ok', [1000]]);
  assert.deepEqual(await visit(900), ['503', []]);
});
