import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs';
import { once } from 'node:events';
import net from 'node:net';
import { test } from 'node:test';
import { setImmediate as yieldToLoop } from 'node:timers/promises';
import { SPLITS } from './split.mjs';

const { schedule } = createRequire(import.meta.url)('./schedule.cjs');

test('입출력 콜백 안에서는 적은 순서와 거꾸로 실행된다', async () => {
  const order = await new Promise((resolve) => readFile(import.meta.filename, () => schedule(resolve)));
  assert.deepEqual(order, ['sync', 'nextTick', 'promise', 'immediate', 'timeout']);
});

for (const [name, split] of Object.entries(SPLITS)) {
  test(`${name}: 나눈 만큼 모두 처리한다`, async () => {
    let issued = 0;
    await split(5, () => (issued += 1));
    assert.equal(issued, 5);
  });
}

const timersDuring = async (split) => {
  let fired = 0;
  const timer = setInterval(() => (fired += 1), 1);
  const spin = () => {
    const until = performance.now() + 3;
    while (performance.now() < until);
  };
  await split(10, spin);
  clearInterval(timer);
  return fired;
};

for (const name of ['nextTick', 'queueMicrotask', 'await']) {
  test(`${name}: 다 끝날 때까지 타이머가 실행되지 않는다`, async () => {
    assert.equal(await timersDuring(SPLITS[name]), 0);
  });
}

for (const name of ['setImmediate', 'setTimeout']) {
  test(`${name}: 사이사이에 타이머가 실행된다`, async () => {
    assert.ok((await timersDuring(SPLITS[name])) > 3);
  });
}

// 요청 콜백에서 조각 1을 실행하는 동안 새 요청이 오고 타이머의 시각도 지나게 한다.
const orderDuringJob = async (split) => {
  const order = [];
  const { promise: answered, resolve } = Promise.withResolvers();
  let other;
  const issue = () => {
    order.push(`조각 ${order.filter((name) => name.startsWith('조각')).length + 1}`);
    if (order.length > 1) return;
    setTimeout(() => order.push('타이머'), 0);
    other.write('health');
    const until = performance.now() + 10;
    while (performance.now() < until);
  };
  const receive = async (data) => {
    if (String(data) === 'health') return resolve(order.push('새 요청'));
    await split(4, issue);
    order.push('끝');
  };
  const server = net.createServer((socket) => socket.on('data', receive)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const connect = async () => {
    const socket = net.connect(server.address().port, '127.0.0.1');
    await once(socket, 'connect');
    return socket;
  };
  const job = await connect();
  other = await connect();
  job.write('issue');
  await answered;
  while (!order.includes('끝')) await new Promise((next) => setTimeout(next, 1));
  job.destroy();
  other.destroy();
  server.close();
  return order;
};

// 본문의 코드처럼 timers/promises의 setImmediate를 기다린다.
const awaitImmediate = async (chunks, issue) => {
  for (let i = 0; i < chunks; i += 1) {
    issue();
    await yieldToLoop();
  }
};

for (const [name, split] of [['setImmediate', SPLITS.setImmediate], ['await setImmediate', awaitImmediate]]) {
  test(`${name}: 둘째 조각까지 같은 바퀴에서 실행하고, 그 뒤에 타이머와 새 요청을 처리한다`, async () => {
    assert.deepEqual(await orderDuringJob(split), ['조각 1', '조각 2', '타이머', '새 요청', '조각 3', '조각 4', '끝']);
  });
}

test('발급이 실패하면 거부한다', async () => {
  await assert.rejects(SPLITS.setImmediate(3, () => { throw new Error('발급 실패'); }), /발급 실패/);
});
