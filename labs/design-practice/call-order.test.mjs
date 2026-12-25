import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { Overloaded } from './gate.mjs';
import { createCallOrder } from './call-order.mjs';

const setup = async (t, handler, maxSockets) => {
  const seen = [];
  const server = http.createServer((req, res) => { seen.push(req.headers); handler(req, res); });
  await new Promise((ok) => server.listen(0, ok));
  const agent = new http.Agent({ keepAlive: true, maxSockets });
  t.after(() => { agent.destroy(); server.closeAllConnections(); server.close(); });
  const request = (order, options) => new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, method: 'POST', agent, ...options }, (res) => {
      res.resume().on('end', () => resolve(res.statusCode)).on('error', reject);
    });
    req.on('error', reject).end(JSON.stringify(order));
  });
  return { seen, agent, request };
};
const later = (ms) => Date.now() + ms;
const queued = (agent) => Object.values(agent.requests).flat().length;

test('넘기는 시간은 전체 데드라인에서 남은 만큼 줄어든다', async (t) => {
  const { seen, request } = await setup(t, (req, res) => res.end(), 2);
  const call = createCallOrder({ request, maxCalls: 2 });
  await call({}, 'k', later(1500));
  await call({}, 'k', later(800));
  const [full, short] = seen.map((h) => Number(h['x-timeout-ms']));
  assert.equal(full, 1150);
  assert.ok(short <= 750 && short > 700, String(short));
  assert.equal(seen[0]['idempotency-key'], 'k');
});

test('남은 시간이 500ms보다 적으면 보내지 않는다', async (t) => {
  const { seen, request } = await setup(t, (req, res) => res.end(), 1);
  const call = createCallOrder({ request, maxCalls: 1 });
  await assert.rejects(call({}, 'k', later(400)), Overloaded);
  assert.equal(seen.length, 0);
});

test('한도를 넘는 호출은 소켓을 기다리지 않고 거절하며, 끝나면 자리를 돌려준다', async (t) => {
  const { agent, request } = await setup(t, async (req, res) => { await sleep(50); res.end(); }, 2);
  const call = createCallOrder({ request, maxCalls: 2 });
  const jobs = [1, 2].map(() => call({}, 'k', later(1500)));
  await assert.rejects(call({}, 'k', later(1500)), Overloaded);
  assert.equal(queued(agent), 0);
  await Promise.all(jobs);
  assert.equal(await call({}, 'k', later(1500)), 200);
});

// Node.js v24.22.2에서 확인한 동작. 그래서 signal만 믿지 않고 maxCalls를 maxSockets 이하로 둔다
test('한도가 없으면 Agent 안에 쌓이고, 취소해도 소켓이 날 때까지 실패를 알리지 않는다', async (t) => {
  const { seen, agent, request } = await setup(t, () => {}, 1);
  const first = assert.rejects(request({}, { signal: AbortSignal.timeout(500) }));
  const second = request({}, { signal: AbortSignal.timeout(100) }).then(() => 'ok', () => 'failed');
  assert.equal(queued(agent), 1);
  assert.equal(await Promise.race([second, sleep(300, 'waiting')]), 'waiting');
  await first;
  assert.equal(await second, 'failed');
  assert.equal(seen.length, 1);
});
