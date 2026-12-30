// 표를 다시 얻고, 이어 붙인 길에 틀린 모양·겹친 요청·일부 환불을 넣어 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { makeShop, money, T1 } from './scenes.mjs';

const book = openChapter('api-contract/13-design-practice');
const bag = { items: ['bag'], seen: { amount: 10000, currency: 'KRW' } };

test('표: 겪게 한 여섯 가지', async () => assert.deepEqual(book.experimentRows(0), await T1()));

test('틀린 모양은 키를 잡지 않아, 고쳐서 같은 키로 보낼 수 있다', async () => {
  const shop = makeShop();
  assert.equal((await shop.send({ items: 'bag' }, 'k')).status, 400);
  assert.equal(shop.parts.db.rows.size, 0);
  assert.equal((await shop.send(bag, 'k')).status, 201);
});

test('값이 달라 멈춘 뒤에는 새 키로 보내야 주문된다', async () => {
  const shop = makeShop({ prices: { bag: money(12000, 'KRW') } });
  const { status, body } = await shop.send(bag, 'k');
  assert.deepEqual([status, body.code, shop.orders.length], [409, 'PRICE_CHANGED', 0]);
  const agreed = { ...bag, seen: body.paid };
  assert.equal((await shop.send(agreed, 'k')).status, 422);
  assert.equal((await shop.send(agreed, 'k2')).status, 201);
  assert.equal((await makeShop().send({ ...bag, seen: { amount: 10000, currency: 'JPY' } })).status, 409);
});

test('나가는 칸은 약속한 것뿐이고, 줄을 모두 환불하면 받은 돈과 같다', async () => {
  const prices = { a: money(3335, 'KRW'), b: money(1999, 'KRW'), c: money(700, 'KRW') };
  const items = ['a', 'b', 'c', 'a'];
  for (let rate = 0; rate <= 10000; rate += 137) {
    const shop = makeShop({ prices, rate });
    const { body: { paid } } = await shop.send({ items, seen: { amount: -1, currency: 'KRW' } });
    const { status, body } = await shop.send({ items, seen: paid });
    assert.equal(status, 201);
    assert.deepEqual(Object.keys(body), ['id', 'paid', 'status', 'orderedAt', 'lines']);
    assert.equal(body.lines.reduce((sum, { price, discount }) => sum + price.amount - discount.amount, 0), paid.amount);
    assert.ok(!JSON.stringify(body).includes('kim'));
  }
});
