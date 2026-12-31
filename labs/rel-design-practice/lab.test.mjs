// 원고의 두 코드로 만든 서버에 고장을 하나씩 넣어 표와 견준다. 가상 시계를 쓰고 컨테이너는 필요 없다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { guarded, plain } from '../rel-common/designs.mjs';
import { FAULTS, runShop } from '../rel-common/shop.mjs';

const book = openChapter('reliability/14-design-practice');
const { takeOrder, NOT_SENT, UNKNOWN } = await book.evaluate('모를 때도 답이 있는 주문', {}, ['takeOrder', 'NOT_SENT', 'UNKNOWN']);
const { makeCaller } = await book.evaluate('상대 하나를 부르는 길', { NOT_SENT, UNKNOWN }, ['makeCaller']);
const before = plain({ waitMs: 3_000, tries: 3 });
const after = guarded(makeCaller, takeOrder, NOT_SENT, UNKNOWN);
const percent = (rate) => `${Math.round(rate * 100)}%`;

test('표: 고장마다 화면과 주문', async () => {
  const rows = [];
  for (const fault of Object.keys(FAULTS)) {
    const [old, fresh] = [await runShop(fault, before), await runShop(fault, after)];
    rows.push([old.view, fresh.view, old.order, fresh.order].map(({ during }) => percent(during)));
    assert.ok(fresh.order.after > 0.98, `${fault}: 고장이 끝나면 곧 돌아온다`);
  }
  assert.deepEqual(book.experimentRows(0).map((row) => row.slice(1)), rows);
});

test('본문: 결제사가 멈춘 동안의 주문', async () => {
  const { order: { list } } = await runShop('deadPay', after);
  const count = (state) => list.filter(({ value }) => value === state).length;
  const say = (n) => `${n.toLocaleString('en-US')}건`;
  for (const n of [list.length, count('확인 중'), count('결제 대기')]) assert.ok(book.text.includes(say(n)), say(n));
  const seconds = Math.round(count('결제 대기') / 10);
  assert.ok(book.text.includes(`${Math.floor(seconds / 60)}분 ${seconds % 60}초`), String(seconds));
  const old = (await runShop('deadPay', before)).order.list.filter(({ ok, value }) => !ok && value === '완료').length;
  assert.ok(JSON.stringify(book.chapter).includes(say(old)), say(old));
});

// 주문 번호마다 상태를 하나 적는 DB와, 부른 수를 세는 결제사.
const makeDesk = (answer, canWait = true) => {
  const [states, paid] = [new Map(), []];
  const begin = async ({ id }) => { const had = states.get(id) ?? null; if (!had) states.set(id, '결제 전'); return had; };
  return { states, paid, hold: async () => true, begin, canWait: () => canWait, pay: async ({ id }) => { paid.push(id); return answer; }, save: async ({ id }, state) => states.set(id, state) };
};

test('원고의 코드: 결제의 답마다 주문의 상태', async () => {
  const seen = [];
  for (const [answer, canWait] of [['approved'], ['declined'], [UNKNOWN], ['처음 보는 답'], [NOT_SENT], [NOT_SENT, false]]) seen.push(await takeOrder({ id: 1 }, makeDesk(answer, canWait)));
  assert.deepEqual(seen, ['완료', '취소', '확인 중', '확인 중', '결제 대기', '취소']);
});

test('원고의 코드: 같은 주문이 함께 와도 결제는 한 번 보낸다', async () => {
  const desk = makeDesk(UNKNOWN);
  assert.deepEqual(await Promise.all([takeOrder({ id: 7 }, desk), takeOrder({ id: 7 }, desk)]), ['확인 중', '결제 전']);
  assert.equal(await takeOrder({ id: 7 }, desk), '확인 중');
  assert.deepEqual(desk.paid, [7]);
});
