// 원고의 SQL과 계산을 그대로 실행하고, 가짜 판매처가 센 수와 견준다.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { startLab } from '../tx-common/lab.mjs';

const book = openChapter('data-collection/02-call-budget');
let lab;
before(async () => { lab = await startLab({ name: 'node-pg-tx-collect-budget', dbMemory: 192, appMemory: 160 }); });
after(() => lab?.stop());
const run = (scene, ...args) => lab.run('collect-call-budget/scenes.mjs', scene, ...args);
const number = (text) => Number(text.match(/\d+/g).at(-1));
const near = (actual, text, slack) => assert.ok(Math.abs(actual - number(text)) <= slack, `${actual} ≠ ${text}`);

test('계산: 부르는 횟수에서 끝나는 때가 나온다', async () => {
  const { finish } = await book.evaluate('끝나는 때를 먼저 계산하기', {}, ['finish']);
  const minutes = (calls, perSecond) => Math.round(finish({ calls, perSecond, perDay: 500_000 }).hours * 60);
  assert.equal(minutes(1_200_000, 10), 33 * 60 + 20);
  assert.equal(finish({ calls: 1_200_000, perSecond: 10, perDay: 500_000 }).days, 3);
  assert.equal(minutes(12_000, 10), 20);
  assert.equal(minutes(48_000, 10), 80);
  assert.equal(minutes(48_000, 7), 114);
});

test('표: 한곳에서 차례를 나눠야 워커를 늘려도 한도를 넘지 않는다', async () => {
  const rows = book.experimentRows(0);
  const plans = [[4, 'own'], [8, 'own'], [4, 'shared'], [8, 'shared']];
  for (const [i, plan] of plans.entries()) {
    const seen = await run('budget', ...plan);
    console.log(plan, seen);
    const [, most, refused, orders] = rows[i];
    near(seen.most, most, plan[1] === 'own' ? number(most) * 0.15 : 1);
    near(seen.refused, refused, plan[1] === 'own' ? number(refused) * 0.15 : 0);
    near(seen.ordersOk, orders, plan[1] === 'own' ? 2 : 0);
  }
});

test('표: 429를 혼자만 들으면 다른 워커가 계속 보낸다', async () => {
  const rows = book.experimentRows(1);
  for (const [i, who] of ['alone', 'all'].entries()) {
    const seen = await run('paused', who);
    console.log(who, seen);
    near(seen.refused, rows[i][1], who === 'all' ? 0 : 1);
  }
});

test('차례를 얻고 끝나면 덜 쓸 뿐이고, 겹쳐 청하면 하나만 얻는다', async () => {
  assert.deepEqual(await run('lostTurn'), [1, 0, 1]);
  assert.equal(await run('together'), 1);
});

test('쉴 시간은 초와 날짜를 모두 읽고, 모르면 정한 만큼 쉰다', async () => {
  const { waitOf } = await book.evaluate('얼마나 쉬어야 하는지 읽기', {}, ['waitOf']);
  const now = Date.parse('Wed, 30 Dec 2026 01:00:00 GMT');
  assert.equal(waitOf('7', now), 7000);
  assert.equal(waitOf('Wed, 30 Dec 2026 01:00:30 GMT', now), 30_000);
  assert.equal(waitOf('Wed, 30 Dec 2026 00:59:00 GMT', now), 0);
  assert.equal(waitOf(null, now), 60_000);
  assert.equal(waitOf('곧', now), 60_000);
});
