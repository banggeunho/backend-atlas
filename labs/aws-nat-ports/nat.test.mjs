import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { AGENTS, call, createStats, summarize } from './caller.mjs';
import { toCommands } from './nat.mjs';
import { createPayment } from './payment.mjs';

const withPayment = async (options, use) => {
  const server = createPayment({ replyMs: 1, idleMs: 60_000, ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    return await use({ host: '127.0.0.1', port: server.address().port, connectMs: 500 });
  } finally {
    server.close();
  }
};

const inTurn = async (count, send) => {
  for (let i = 0; i < count; i += 1) await send();
};

test('IP 하나에는 정한 수의 포트만 쓴다', () => {
  assert.match(toCommands({ ips: ['10.0.0.5'], ports: 55 })[1], /--to-source 10\.0\.0\.5:20000-20054$/);
});

test('IP가 둘이면 새 연결마다 번갈아 고른다', () => {
  const [, first, second] = toCommands({ ips: ['10.0.0.5', '10.0.0.6'], ports: 55 });
  assert.match(first, /--every 2 --packet 0/);
  assert.doesNotMatch(second, /statistic/);
});

test('요청마다 Agent를 새로 만들면 끝난 연결이 요청 수만큼 남는다', () =>
  withPayment({}, async (target) => {
    const pick = AGENTS.perRequest();
    const stats = createStats();
    const agents = [];
    await inTurn(3, () => {
      agents.push(pick());
      return call({ ...target, agent: agents.at(-1) }, stats);
    });
    assert.equal(summarize(stats).maxOpen, 3);
    agents.forEach((agent) => agent.destroy());
  }));

test('Agent 하나를 같이 쓰면 연결 하나를 다시 쓴다', () =>
  withPayment({}, async (target) => {
    const agent = AGENTS.shared()();
    const stats = createStats();
    await inTurn(3, () => call({ ...target, agent }, stats));
    assert.equal(summarize(stats).maxOpen, 1);
    agent.destroy();
  }));

test('상한을 넘은 요청은 기다리다가 정한 시간이 지나면 포기한다', () =>
  withPayment({ replyMs: 200 }, async (target) => {
    const agent = AGENTS.shared({ maxSockets: 1 })();
    const stats = createStats();
    await Promise.all([1, 2].map(() => call({ ...target, agent, waitMs: 50 }, stats)));
    const { waited, maxOpen, maxActive } = summarize(stats);
    assert.deepEqual({ waited, maxOpen, maxActive }, { waited: 1, maxOpen: 1, maxActive: 2 });
    agent.destroy();
  }));

test('기다리기를 포기한 요청은 연결이 빌 때까지 붙잡히지 않는다', () =>
  withPayment({ replyMs: 300 }, async (target) => {
    const agent = AGENTS.shared({ maxSockets: 1 })();
    const stats = createStats();
    const first = call({ ...target, agent }, stats);
    await call({ ...target, agent, waitMs: 50 }, stats);
    assert.deepEqual(stats.results.map((r) => r.result), ['waited']);
    await first;
    agent.destroy();
  }));

test('연결 실패율은 목적지마다 따로 센다', () => {
  const results = [{ host: 'a', result: 'ok' }, { host: 'a', result: 'connect' }, { host: 'b', result: 'ok' }];
  assert.deepEqual(summarize({ ...createStats(), results }).failedPercent, { a: 50, b: 0 });
});

test('가장 오래 걸린 시간은 성공한 요청에서만 고른다', () => {
  const results = [{ result: 'ok', ms: 10 }, { result: 'connect', ms: 900 }];
  assert.equal(summarize({ ...createStats(), results }).slowestMs, 10);
});
