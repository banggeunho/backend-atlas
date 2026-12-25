import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';
import { Server } from 'socket.io';
import { io } from 'socket.io-client';
import { allowOrigin, authenticate, sendOrDrop } from './guards.mjs';
import { createHistory } from './history.mjs';
import { createReceiver } from './receiver.mjs';

const ORIGIN = 'https://shop.example';

const start = async (options = {}, verify = (token) => (token === 'good' ? { id: 7 } : null)) => {
  const httpServer = http.createServer();
  const server = new Server(httpServer, { allowRequest: allowOrigin(new Set([ORIGIN])), ...options });
  server.use(authenticate(verify));
  httpServer.listen(0);
  await once(httpServer, 'listening');
  return { server, url: `http://127.0.0.1:${httpServer.address().port}` };
};

const attempt = (url, { origin, token, transport }) =>
  new Promise((resolve) => {
    const socket = io(url, { reconnection: false, forceNew: true, timeout: 2000, transports: [transport], auth: { token }, extraHeaders: origin ? { origin } : {} });
    const done = (result) => { socket.close(); resolve(result); };
    socket.once('connect', () => done('connected'));
    socket.once('connect_error', (e) => done(e.message));
  });

test('Origin이 있으면 허용 목록과 토큰을 모두 확인한다', async (t) => {
  const { server, url } = await start();
  t.after(() => server.close());
  for (const transport of ['polling', 'websocket']) {
    const ok = { origin: ORIGIN, token: 'good', transport };
    assert.equal(await attempt(url, ok), 'connected');
    assert.equal(await attempt(url, { ...ok, token: 'bad' }), 'unauthorized');
    assert.notEqual(await attempt(url, { ...ok, origin: 'https://evil.example' }), 'connected');
  }
});

test('Origin이 없으면 폴링은 토큰으로 판단하고 WebSocket은 거절한다', async (t) => {
  const { server, url } = await start();
  t.after(() => server.close());
  assert.equal(await attempt(url, { token: 'good', transport: 'polling' }), 'connected');
  assert.equal(await attempt(url, { token: 'bad', transport: 'polling' }), 'unauthorized');
  assert.notEqual(await attempt(url, { token: 'good', transport: 'websocket' }), 'connected');
});

test('verify가 예외를 던지거나 Promise를 돌려줘도 인증 결과를 따른다', async (t) => {
  const verify = async (token) => {
    if (token === 'boom') throw new Error('down');
    return token === 'good' ? { id: 7 } : null;
  };
  const { server, url } = await start({}, verify);
  t.after(() => server.close());
  const base = { origin: ORIGIN, transport: 'websocket' };
  assert.equal(await attempt(url, { ...base, token: 'good' }), 'connected');
  assert.equal(await attempt(url, { ...base, token: 'boom' }), 'unauthorized');
});

// 한 번 연결한 뒤 끊고, 그 사이에 권한을 회수한다
const reconnectAfterRevoke = async (t, recovery) => {
  let allowed = true;
  let calls = 0;
  const verify = () => { calls += 1; return allowed ? { id: 7 } : null; };
  const { server, url } = await start({ connectionStateRecovery: recovery }, verify);
  t.after(() => server.close());
  server.on('connection', (s) => s.emit('seed'));
  const socket = io(url, { transports: ['websocket'], reconnectionDelay: 100, randomizationFactor: 0, auth: { token: 'good' }, extraHeaders: { origin: ORIGIN } });
  t.after(() => socket.close());
  await new Promise((r) => socket.once('seed', r));
  allowed = false;
  socket.io.engine.close();
  const result = await new Promise((r) => {
    socket.once('connect', () => r(`connected, recovered=${socket.recovered}`));
    socket.once('connect_error', (e) => r(e.message));
  });
  return { result, calls };
};

test('복구 기본 설정은 인증을 건너뛰어 권한을 회수해도 다시 붙는다', async (t) => {
  assert.deepEqual(await reconnectAfterRevoke(t, {}), { result: 'connected, recovered=true', calls: 1 });
});

test('skipMiddlewares: false면 복구할 때도 인증해 거절한다', async (t) => {
  assert.deepEqual(await reconnectAfterRevoke(t, { skipMiddlewares: false }), { result: 'unauthorized', calls: 2 });
});

test('밀린 패킷이 한도에 닿으면 보내지 않고 ws 연결까지 버린다', () => {
  const calls = [];
  const socket = (length, connected = true) => ({
    connected,
    conn: { writeBuffer: { length }, close: (discard) => calls.push(['close', discard]), transport: { socket: { terminate: () => calls.push(['terminate']) } } },
    emit: (event) => calls.push(['emit', event]),
  });
  assert.equal(sendOrDrop(socket(2), 'a', 1, 3), true);
  assert.equal(sendOrDrop(socket(3), 'b', 1, 3), false);
  assert.equal(sendOrDrop(socket(0, false), 'c', 1, 3), false);
  assert.deepEqual(calls, [['emit', 'a'], ['close', true], ['terminate']]);
});

const withRedis = async (t, key) => {
  const redis = new Redis({ host: 'redis' });
  t.after(() => redis.quit());
  const old = await redis.keys(`${key}:*`);
  if (old.length) await redis.del(old);
  return redis;
};

test('발급과 저장을 나누면 뒤 번호만 보이는 순간이 생긴다', async (t) => {
  const redis = await withRedis(t, 'naive');
  const first = await redis.incr('naive:id');
  const second = await redis.incr('naive:id');
  await redis.zadd('naive:list', second, 'b');
  assert.deepEqual([first, await redis.zrange('naive:list', 0, -1, 'WITHSCORES')], [1, ['b', '2']]);
});

test('동시에 발행해도 저장된 번호는 빠짐없이 순서대로다', async (t) => {
  const redis = await withRedis(t, 'order');
  const writers = Array.from({ length: 4 }, () => new Redis({ host: 'redis' }));
  t.after(() => Promise.all(writers.map((w) => w.quit())));
  const histories = writers.map((w) => createHistory(w, { prefix: 'order' }));
  const reader = createHistory(redis, { prefix: 'order' });
  const adds = Array.from({ length: 200 }, (_, i) => histories[i % 4].add('u1', { n: i }));
  const reads = Array.from({ length: 50 }, () => reader.after('u1', 0));
  const contiguous = (events) => events.every((e, i) => e.id === i + 1);
  assert.ok((await Promise.all(reads)).every(contiguous));
  await Promise.all(adds);
  const stored = await reader.after('u1', 0);
  assert.equal(stored.length, 200);
  assert.ok(contiguous(stored));
});

test('사용자별로 보관하고, 보관 범위를 벗어나면 null', async (t) => {
  const history = createHistory(await withRedis(t, 't'), { prefix: 't', limit: 3 });
  assert.deepEqual(await history.after('a', 0), []);
  for (let i = 0; i < 5; i += 1) await history.add('a', { owner: 'a' });
  assert.deepEqual(await history.after('b', 0), []);
  assert.deepEqual((await history.after('a', 3)).map((e) => e.id), [4, 5]);
  assert.deepEqual((await history.after('a', 2)).map((e) => e.id), [3, 4, 5]);
  assert.equal(await history.after('a', 1), null);
});

test('Redis 데이터가 사라져 번호가 되돌아가면 null', async (t) => {
  const redis = await withRedis(t, 'lost');
  const history = createHistory(redis, { prefix: 'lost' });
  for (let i = 0; i < 5; i += 1) await history.add('a', {});
  assert.deepEqual(await history.after('a', 5), []);
  await redis.del(await redis.keys('lost:*'));
  assert.equal(await history.after('a', 5), null);
  await history.add('a', {});
  assert.equal(await history.after('a', 5), null);
});

const receiverOf = () => {
  const auth = { lastId: 0 };
  const applied = [];
  const timers = [];
  let stalls = 0;
  const receiver = createReceiver({ auth, apply: (e) => applied.push(e.id), onStall: () => { stalls += 1; }, schedule: (fn) => timers.push(fn) });
  return { auth, applied, receiver, tick: () => timers.shift()?.(), stalls: () => stalls };
};

test('1, 3, 2로 받아도 1, 2, 3으로 적용하고 처리한 번호는 남기지 않는다', () => {
  const { auth, applied, receiver } = receiverOf();
  [1, 3, 3].forEach((id) => receiver.receive({ id }));
  assert.deepEqual(applied, [1]);
  receiver.receive({ id: 2 });
  assert.deepEqual(applied, [1, 2, 3]);
  assert.equal(auth.lastId, 3);
  assert.equal(receiver.pendingSize(), 0);
});

test('결번이 채워지지 않으면 다시 읽게 하고, 기준 번호에서 이어 간다', () => {
  const { auth, applied, receiver, tick, stalls } = receiverOf();
  [2, 6].forEach((id) => receiver.receive({ id }));
  tick();
  assert.equal(stalls(), 1);
  receiver.reset(5);
  assert.deepEqual(applied, [6]);
  assert.equal(auth.lastId, 6);
  assert.equal(receiver.pendingSize(), 0);
});
