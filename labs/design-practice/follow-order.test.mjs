import test from 'node:test';
import assert from 'node:assert/strict';
import { createFollow } from './follow-order.mjs';

const tick = () => new Promise(setImmediate);

const setup = (check) => {
  const sources = [];
  const orders = [];
  const stops = [];
  const open = () => {
    const source = { readyState: 1, close() { this.readyState = 2; } };
    sources.push(source);
    return source;
  };
  createFollow({
    open, check, sleep: async () => {}, random: () => 0,
    onOrder: (o) => orders.push(o), onStop: (s) => stops.push(s),
  })(1);
  const fail = async () => { const s = sources.at(-1); s.readyState = 2; s.onerror(); await tick(); };
  return { sources, orders, stops, fail };
};

test('브라우저가 스스로 재연결하는 중이면 새로 열지 않는다', async () => {
  const { sources } = setup(async () => assert.fail('조회하면 안 됨'));
  sources[0].readyState = 0;
  sources[0].onerror();
  await tick();
  assert.equal(sources.length, 1);
});

for (const status of [401, 403, 404]) {
  test(`${status}이면 다시 열지 않는다`, async () => {
    const { sources, stops, fail } = setup(async () => ({ status }));
    await fail();
    assert.equal(sources.length, 1);
    assert.deepEqual(stops, [status]);
  });
}

test('204로 끝난 주문은 마지막 상태만 보여 주고 멈춘다', async () => {
  const { sources, orders, fail } = setup(async () => ({ status: 200, order: { done: true } }));
  await fail();
  assert.equal(sources.length, 1);
  assert.deepEqual(orders, [{ done: true }]);
});

test('일시 장애가 이어지면 5번만 다시 연다', async () => {
  const { sources, stops, fail } = setup(async () => { throw new Error('network'); });
  for (let i = 0; i < 8 && !stops.length; i += 1) await fail();
  assert.equal(sources.length, 6);
  assert.deepEqual(stops, ['retry-later']);
});

test('끝난 상태를 받으면 연결을 닫는다', () => {
  const { sources } = setup(async () => ({ status: 200 }));
  sources[0].onmessage({ data: '{"done":true}' });
  assert.equal(sources[0].readyState, 2);
});
