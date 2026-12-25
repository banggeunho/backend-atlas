import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { createWatch } from './watch-order.mjs';

class FakeRes extends EventEmitter {
  out = '';
  destroyed = false;
  writeHead(status) { this.status = status; return this; }
  write(text) { assert.ok(!this.destroyed, '닫힌 뒤에 쓰면 안 됨'); this.out += text; }
  end() { this.ended = true; }
  close() { this.destroyed = true; this.emit('close'); }
  versions() { return [...this.out.matchAll(/"version":(\d+)/g)].map((m) => Number(m[1])); }
}

const tick = () => new Promise(setImmediate);

const setup = (load, ready = Promise.resolve()) => {
  const listeners = new Set();
  const errors = [];
  const subscribe = async (id, fn) => {
    await ready;
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  const watch = createWatch({ load, subscribe, random: () => 0, log: (e) => errors.push(e) });
  const publish = (order) => listeners.forEach((fn) => fn(order));
  return { watch, publish, listeners, errors };
};

test('남의 주문은 404이고 구독하지 않는다', async () => {
  const { watch, listeners } = setup(async () => null);
  const res = new FakeRes();
  await watch(res, 'u', 1);
  assert.equal(res.status, 404);
  assert.equal(listeners.size, 0);
});

test('구독이 끝난 뒤에 다시 읽어, 그사이 바뀐 상태를 보낸다', async () => {
  let version = 0;
  let loads = 0;
  const gate = Promise.withResolvers();
  const { watch } = setup(async () => { loads += 1; return { version }; }, gate.promise);
  const res = new FakeRes();
  const done = watch(res, 'u', 1);
  await tick();
  assert.deepEqual(res.versions(), [0]);
  assert.equal(loads, 1);
  version = 1;
  gate.resolve();
  await done;
  assert.deepEqual(res.versions(), [0, 1]);
  res.close();
});

test('구독을 기다리는 사이 끊기면 구독을 해제하고 더 읽지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const gate = Promise.withResolvers();
  let loads = 0;
  const { watch, listeners } = setup(async () => { loads += 1; return { version: 1 }; }, gate.promise);
  const res = new FakeRes();
  const done = watch(res, 'u', 1);
  await tick();
  res.close();
  gate.resolve();
  await done;
  assert.equal(listeners.size, 0);
  const before = loads;
  t.mock.timers.tick(120_000);
  await tick();
  assert.equal(loads, before);
});

test('구독에 실패하면 기록하고 30초 조회로 이어 간다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let version = 1;
  const { watch, errors } = setup(async () => ({ version }), Promise.reject(new Error('redis')));
  const res = new FakeRes();
  await watch(res, 'u', 1);
  assert.match(errors[0].message, /redis/);
  version = 2;
  t.mock.timers.tick(30_000);
  await tick();
  assert.deepEqual(res.versions(), [1, 2]);
  res.close();
});

test('늦게 온 옛 상태는 보내지 않는다', async () => {
  const { watch, publish } = setup(async () => ({ version: 2 }));
  const res = new FakeRes();
  await watch(res, 'u', 1);
  publish({ version: 3 });
  publish({ version: 2 });
  assert.deepEqual(res.versions(), [2, 3]);
  res.close();
});

test('조회가 30초를 넘겨도 겹쳐서 읽지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const slow = Promise.withResolvers();
  let loads = 0;
  const { watch } = setup(() => { loads += 1; return loads < 3 ? Promise.resolve({ version: loads }) : slow.promise; });
  const res = new FakeRes();
  await watch(res, 'u', 1);
  t.mock.timers.tick(30_000);
  t.mock.timers.tick(90_000);
  await tick();
  assert.equal(loads, 3);
  slow.resolve({ version: 3 });
  await tick();
  t.mock.timers.tick(30_000);
  assert.equal(loads, 4);
  res.close();
});

test('15초마다 주석을 보내고, 닫히면 구독과 타이머를 멈춘다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let loads = 0;
  const { watch, listeners } = setup(async () => { loads += 1; return { version: 1 }; });
  const res = new FakeRes();
  await watch(res, 'u', 1);
  t.mock.timers.tick(15_000);
  assert.match(res.out, /\n:\n\n$/);
  res.close();
  assert.equal(listeners.size, 0);
  t.mock.timers.tick(60_000);
  assert.equal(loads, 2);
});

test('다시 읽기에 실패해도 연결을 유지하고 기록한다', async () => {
  let n = 0;
  const { watch, errors, listeners } = setup(async () => { n += 1; if (n > 1) throw new Error('db'); return { version: 1 }; });
  const res = new FakeRes();
  await watch(res, 'u', 1);
  assert.equal(errors.length, 1);
  assert.equal(listeners.size, 1);
  res.close();
});

test('실제 HTTP 연결이 구독을 기다리는 사이 끊겨도 구독이 남지 않는다', async (t) => {
  const gate = Promise.withResolvers();
  const { watch, listeners } = setup(async () => ({ version: 1 }), gate.promise);
  const finished = Promise.withResolvers();
  const closed = Promise.withResolvers();
  const server = http.createServer((req, res) => {
    res.on('close', closed.resolve);
    watch(res, 'u', 1).then(finished.resolve, finished.reject);
  });
  await new Promise((ok) => server.listen(0, ok));
  t.after(() => server.close());
  const req = http.get({ port: server.address().port }, (res) => res.once('data', () => req.destroy()).on('error', () => {}));
  req.on('error', () => {});
  await closed.promise;
  gate.resolve();
  await finished.promise;
  assert.equal(listeners.size, 0);
});
