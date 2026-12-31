// 원고의 코드로 저장을 넘기고 되돌아오며 표를 확인한다. 장면마다 컨테이너를 새로 띄운다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { PAIR_SETTINGS } from '../split-common/settings.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-split/10-cutover');
const scene = async (...args) => {
  const lab = await startLab({ name: 'node-pg-tx-split-cutover', settings: PAIR_SETTINGS, lifetime: 90 });
  try { return await lab.run('split-cutover/scenes.mjs', ...args); } finally { lab.stop(); }
};

test('표: 두 곳이 함께 저장을 받으면 덮이고 사라진다', async () => {
  const naive = await scene('naive');
  const careful = await scene('careful');
  const [amount, answered, arrived, flow] = book.experimentRows(0);
  assert.deepEqual([naive.amount, careful.amount], [300, 500]);
  assert.deepEqual(amount.slice(1), ['300으로 덮임', '500']);
  assert.deepEqual(answered.slice(1), [naive, careful].map((one) => `${one.answered}건`));
  assert.deepEqual(arrived.slice(1), [naive, careful].map((one) => `${one.arrived}건`));
  assert.equal(naive.stuck, true, flow[1]);
  assert.deepEqual(careful.refused, ['42501', '42501']);
});

test('코드: 진행 중인 저장이 끝난 뒤에 닫히고, 기다리던 저장은 거절되고, 조회는 된다', async () => {
  assert.deepEqual(await scene('closing'), { first: 300, late: '42501', second: 100, reading: 1000 });
});

test('표: 거꾸로 흘려 두어야 돌아갈 수 있다', async () => {
  const seen = [await scene('back'), await scene('back', 'reverse')];
  assert.deepEqual(book.experimentRows(1).map((row) => [row[1], parseInt(row[2], 10)]), seen.map(({ missing, amount }) => [`${missing}건`, amount]));
  assert.deepEqual(seen.map(({ behindLoop }) => behindLoop), [900, 900], '되돌아온 변경이 새 DB를 덮지 않는다');
  const { early, later, top } = seen[1];
  assert.deepEqual({ early, later, top }, { early: '23505', later: true, top: 1201 }, '번호를 맞춰야 옛 DB가 새 주문을 받는다');
});

test('카드: 지문은 어긋난 구간만 가리킨다', async () => {
  assert.deepEqual(await scene('compare'), { same: [], after: [5, 10], counts: [1000, 999] });
});
