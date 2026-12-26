import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { createLoadBalancer } from './lb.mjs';

const LIMITS = { connect: 1_000, idle: 200 };
const CHECK = { interval: 60_000, timeout: 500, healthy: 2, unhealthy: 2 };

const requestThrough = async (handler) => {
  const app = http.createServer(handler).listen(0, '127.0.0.1');
  await once(app, 'listening');
  const logs = [];
  const lb = createLoadBalancer({ limits: LIMITS, check: CHECK, log: (l) => logs.push(l) });
  lb.register({ host: '127.0.0.1', port: app.address().port }, 'healthy');
  const [res] = await once(http.get({ port: await lb.listen(), agent: false }), 'response');
  res.resume();
  lb.close();
  app.close();
  app.closeAllConnections();
  return { status: res.statusCode, log: logs[0] };
};

const drip = (times, last) => (_, res) => {
  let sent = 0;
  const timer = setInterval(() => {
    sent += 1;
    res.write('.');
    if (sent < times) return;
    clearInterval(timer);
    last(res);
  }, 100);
};

test('데이터가 계속 오면 대기 시간보다 오래 걸려도 기다린다', async () => {
  const { status } = await requestThrough(drip(5, (res) => res.end()));
  assert.equal(status, 200);
});

test('데이터가 멈추면 504로 끝낸다', async () => {
  const { status } = await requestThrough(drip(2, () => {}));
  assert.equal(status, 504);
});

test('본문을 받다가 끊기면 502로 끝낸다', async () => {
  const { status, log } = await requestThrough(drip(2, (res) => res.destroy()));
  assert.equal(status, 502);
  assert.equal(log.reason, '도중에 끊김');
});
