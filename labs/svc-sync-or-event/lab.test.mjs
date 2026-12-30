// 표를 다시 얻고, 보내다 멈춰도 빠지는 것이 없는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { place, relay, T1, T2 } from './scenes.mjs';

const book = openChapter('service-evolution/06-sync-or-event');
test('표: 기다리는 수와 성공', () => assert.deepEqual(book.experimentRows(0), T1()));
test('표: 알림이 멈춘 10분', async () => assert.deepEqual(book.experimentRows(1), await T2()));
test('보내다 멈추면 남은 것부터 다시 보낸다', async () => {
  const db = { orders: [], outbox: [] };
  [1, 2, 3].forEach((id) => place(db, { id }));
  const got = [];
  const send = (until) => async ({ order: id }) => { if (id > until) throw new Error('멈춤'); got.push(id); };
  await assert.rejects(relay(db.outbox, send(1)));
  await relay(db.outbox, send(9));
  assert.deepEqual(got, [1, 2, 3]);
  await relay(db.outbox, send(9));
  assert.equal(got.length, 3);
});
test('보낸 뒤 적기 전에 꺼지면 두 번 간다', async () => {
  const db = { orders: [], outbox: [] };
  place(db, { id: 1 });
  const got = [];
  await assert.rejects(relay(db.outbox, async ({ order: id }) => { got.push(id); throw new Error('답만 잃음'); }));
  await relay(db.outbox, async ({ order: id }) => { got.push(id); });
  assert.deepEqual(got, [1, 1]);
});
test('늘 실패하는 이벤트 하나가 뒤의 것을 모두 막는다', async () => {
  const db = { orders: [], outbox: [] };
  [1, 2, 3].forEach((id) => place(db, { id }));
  const got = [];
  const send = async ({ order }) => { if (order === 1) throw new Error('없는 주소'); got.push(order); };
  for (let i = 0; i < 5; i += 1) await relay(db.outbox, send).catch(() => {});
  assert.deepEqual(got, []);
});
test('앞의 것이 끝나기 전에 또 돌면 같은 것을 여러 번 보낸다', async () => {
  const db = { orders: [], outbox: [] };
  [1, 2, 3].forEach((id) => place(db, { id }));
  let sent = 0;
  const send = async () => { sent += 1; await null; };
  await Promise.all([relay(db.outbox, send), relay(db.outbox, send)]);
  assert.equal(sent, 6);
});
test('같은 주문의 이벤트도 번호는 서로 다르다', () => {
  const db = { orders: [], outbox: [] };
  [1, 1].forEach((id) => place(db, { id }));
  assert.notEqual(db.outbox[0].id, db.outbox[1].id);
});
