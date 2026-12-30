// 표를 다시 얻고, 규칙의 경계와 유스케이스의 순서를 따로 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { cancel, cancelAllInOne, decide, NOW, ORDERS, parts, T1 } from './scenes.mjs';

const book = openChapter('code-structure/02-boundaries');
test('표: 규칙마다 쓴 바깥 부품', async () => assert.deepEqual(book.experimentRows(0), await T1()));

test('원고의 코드: 7일의 경계와 배송 중', () => {
  const after = (ms) => ({ ...ORDERS.done, deliveredAt: new Date(NOW - 7 * 86_400_000 - ms) });
  assert.deepEqual(decide(after(0), NOW), { ok: true, refund: 10000 });
  assert.equal(decide(after(1), NOW).ok, false);
  for (const status of ['shipping', 'canceled', '모르는 상태']) assert.equal(decide({ ...ORDERS.done, status }, NOW).ok, false);
});

test('원고의 코드: 환불은 저장과 같은 트랜잭션에 예약하고, 안 되면 아무것도 적지 않는다', async () => {
  const p = parts(ORDERS.paid);
  assert.deepEqual(await cancel('o1', p), { ok: true, refund: 13000 });
  assert.deepEqual(p.calls, ['DB', '시계', 'DB', '저장 13000', 'DB']);
  assert.deepEqual(p.queued, [13000]);
  const no = parts(ORDERS.late);
  assert.equal((await cancel('o1', no)).ok, false);
  assert.deepEqual(no.calls, ['DB', '시계']);
});

test('처음 서비스는 결제사가 멈추면 취소하지 못한다', async () => {
  await assert.rejects(cancelAllInOne('o1', parts(ORDERS.paid, { payerDown: true })));
  assert.equal((await cancel('o1', parts(ORDERS.paid, { payerDown: true }))).ok, true);
});

test('원고의 말: 이미 취소된 주문을 다시 취소하면 환불을 또 예약하지 않는다', async () => {
  const p = parts({ ...ORDERS.paid, status: 'canceled' });
  assert.deepEqual(await cancel('o1', p), { ok: false, why: '지금은 취소할 수 없음' });
  assert.deepEqual(p.queued, []);
});
