// 표를 다시 세고, 원고의 코드를 네 상황과 막혀야 할 부탁으로 돌린다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { CASES, T1 } from './scenes.mjs';

const book = openChapter('llm/05-tools');

test('표: 무엇을 보고 막느냐', () => assert.deepEqual(book.experimentRows(0), T1()));

function ledger() {
  const rows = new Map();
  return {
    rows,
    claim: async (key) => { if (rows.has(key)) return rows.get(key); rows.set(key, { state: '확인 중' }); return undefined; },
    set: async (key, state) => rows.set(key, { state }),
  };
}

test('원고의 코드: 상황마다 맞는 수만큼 환불하고, 동시에 와도 같다', async () => {
  const { refund } = await book.evaluate('같은 환불이면 한 번만', {}, ['refund']);
  for (const { calls, right } of CASES) {
    const paid = [];
    const rows = ledger();
    await Promise.all(calls.map((call) => refund(call, rows, async (one) => { paid.push(one.key); return '환불됨'; })));
    assert.equal(paid.length, right);
  }
});

test('원고의 코드: 답이 늦으면 확인 중이고, 다시 부탁해도 보내지 않는다', async () => {
  const { refund } = await book.evaluate('같은 환불이면 한 번만', {}, ['refund']);
  const rows = ledger();
  let sent = 0;
  const slow = async () => { sent += 1; throw new Error('시간 초과'); };
  const input = { orderId: 'o1', item: '가방' };
  assert.deepEqual(await refund(input, rows, slow), { state: '확인 중' });
  assert.deepEqual(await refund(input, rows, slow), { state: '확인 중' });
  assert.equal(sent, 1);
});

test('원고의 코드: 없는 도구, 틀린 값, 남의 주문, 큰돈은 실행하지 않는다', async () => {
  const { run } = await book.evaluate('부탁 하나를 따지는 순서', {}, ['run']);
  let ran = 0;
  const tools = { refund: {
    read: (input) => (input.amount > 0 ? input : null),
    may: async (who, input) => input.orderId.startsWith(`${who}-`),
    needsPerson: (input) => input.amount > 10000,
    propose: async () => 'p1',
    run: async () => { ran += 1; return { state: '환불됨' }; },
  } };
  const ask = (name, input) => run({ name, input }, 'kim', new Map(Object.entries(tools)));
  assert.equal((await ask('erase', {})).state, '없는 도구');
  assert.equal((await ask('refund', { amount: -1 })).state, '입력이 틀림');
  assert.equal((await ask('refund', { orderId: 'lee-1', amount: 100 })).state, '할 수 없음');
  assert.deepEqual(await ask('refund', { orderId: 'kim-1', amount: 50000 }), { state: '사람 확인을 기다림', id: 'p1' });
  assert.equal(ran, 0);
  assert.equal((await ask('refund', { orderId: 'kim-1', amount: 100 })).state, '환불됨');
});

test('원고의 코드: 타고난 이름은 도구가 아니다', async () => {
  const { run } = await book.evaluate('부탁 하나를 따지는 순서', {}, ['run']);
  await assert.doesNotReject(run({ name: 'toString', input: {} }, 'kim', new Map()));
});

test('원고의 코드: 거절은 거절로 적고, 부탁에 섞인 key와 금액은 결제사로 가지 않는다', async () => {
  const { refund } = await book.evaluate('같은 환불이면 한 번만', {}, ['refund']);
  const rows = ledger();
  const sent = [];
  const no = async (one) => { sent.push(one); return '거절됨'; };
  assert.deepEqual(await refund({ orderId: 'o1', item: '가방', key: '가짜', amount: 1 }, rows, no), { state: '거절됨' });
  assert.deepEqual(sent, [{ key: 'o1:가방', orderId: 'o1', item: '가방' }]);
  assert.equal(rows.rows.get('o1:가방').state, '거절됨');
});
