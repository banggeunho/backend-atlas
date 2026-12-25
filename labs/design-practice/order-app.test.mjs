import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrderApp } from './order-app.mjs';

const start = async (t, options = {}) => {
  const server = createOrderApp({ maxQueue: 10, needMs: -Infinity, work: async () => {}, ...options });
  await new Promise((ok) => server.listen(0, ok));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return (path, method = 'GET', headers = {}) => fetch(base + path, { method, headers });
};
const order = (send, ms) => send('/api/orders', 'POST', ms === undefined ? {} : { 'x-timeout-ms': ms });

test('접수하면 202와 결과를, 처리 수를 돌려준다', async (t) => {
  const send = await start(t);
  const res = await order(send, '1150');
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { code: 'accepted' });
  assert.deepEqual(await (await send('/stats')).json(), { worked: 1, running: 0, waiting: 0 });
});

test('남은 시간 헤더가 없거나 이상하면 400이다', async (t) => {
  const send = await start(t);
  for (const ms of [undefined, 'abc', '-1', '0', '1e3', '999999'])
    assert.equal((await order(send, ms)).status, 400, String(ms));
});

test('줄이 차면 busy와 Retry-After를 준다', async (t) => {
  let release;
  const send = await start(t, { limit: 1, maxQueue: 1, work: () => new Promise((ok) => { release = ok; }) });
  const first = order(send, '5000');
  while ((await (await send('/stats')).json()).running < 1);
  const second = order(send, '5000');
  while ((await (await send('/stats')).json()).waiting < 1);
  const third = await order(send, '5000');
  assert.equal(third.status, 503);
  assert.equal(third.headers.get('retry-after'), '2');
  assert.deepEqual(await third.json(), { code: 'busy' });
  release();
  await first;
  release();
  await second;
});

test('없는 경로는 404, 다른 메서드는 405이고 서버는 계속 돈다', async (t) => {
  const send = await start(t);
  assert.equal((await send('/nope')).status, 404);
  assert.equal((await send('/constructor')).status, 404);
  const wrong = await send('/api/orders');
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get('allow'), 'POST');
  assert.equal((await send('/health')).status, 200);
});
