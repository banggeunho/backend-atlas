import http from 'node:http';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { Server } from 'socket.io';
import { Redis } from 'ioredis';
import { createAdapter as pubsubAdapter } from '@socket.io/redis-adapter';
import { createAdapter as streamsAdapter } from '@socket.io/redis-streams-adapter';
import { createCuttableProxy } from './net-cut.mjs';
import { createHistory } from './history.mjs';
import { authenticate, sendOrDrop } from './guards.mjs';

const { NAME, ADAPTER, RECOVERY, PING_INTERVAL } = process.env;

const proxy = createCuttableProxy({ host: 'redis', port: 6379 });
proxy.server.listen(6380, '127.0.0.1');
await once(proxy.server, 'listening');
const redis = () => new Redis({ port: 6380, retryStrategy: () => 200, maxRetriesPerRequest: null }).on('error', () => {});

const ADAPTERS = {
  none: () => undefined,
  pubsub: () => pubsubAdapter(redis(), redis()),
  streams: () => streamsAdapter(redis()),
};

// 보관함은 끊기 실험의 영향을 받지 않게 Redis에 바로 연결한다
const history = createHistory(new Redis({ host: 'redis' }));
const errors = {};
const httpServer = http.createServer();
const options = {
  adapter: ADAPTERS[ADAPTER](),
  pingInterval: Number(PING_INTERVAL),
  // 기본값 true는 복구할 때 인증 미들웨어를 건너뛴다
  ...(RECOVERY === 'on' && { connectionStateRecovery: { skipMiddlewares: false } }),
};
const io = new Server(httpServer, options);

io.engine.on('connection_error', (e) => { errors[e.message] = (errors[e.message] ?? 0) + 1; });

// 실험용 토큰: user-<id>
io.use(authenticate((token) => (token?.startsWith('user-') ? { id: token.slice(5) } : null)));

const replay = async (socket, userId, lastId) => {
  const events = await history.after(userId, lastId);
  if (!events) return socket.emit('reload');
  for (const e of events) socket.emit('news', e);
};

io.on('connection', (socket) => {
  socket.emit('hello', NAME);
  const { userId } = socket.data;
  socket.join(`user:${userId}`);
  const { lastId } = socket.handshake.auth;
  if (!Number.isInteger(lastId)) return;
  replay(socket, userId, lastId).catch(() => socket.emit('reload'));
});

const publish = async (userId, count, gap) => {
  for (let i = 0; i < count; i += 1) {
    const event = await history.add(userId, { from: NAME });
    io.to(`user:${userId}`).emit('news', event);
    await sleep(gap);
  }
};

const localSockets = () => [...io.of('/').sockets.values()];

const drain = async (batch, every) => {
  const targets = localSockets();
  while (targets.length) {
    targets.splice(0, batch).forEach((s) => s.conn.close());
    await sleep(every);
  }
};

const flood = async ({ count, size, mode }) => {
  const payload = 'x'.repeat(size);
  const [socket] = localSockets();
  const send = {
    plain: () => socket.emit('bulk', payload),
    volatile: () => socket.volatile.emit('bulk', payload),
    guard: () => socket.connected && sendOrDrop(socket, 'bulk', payload),
  }[mode];
  let peak = 0;
  for (let i = 0; i < count; i += 1) {
    send();
    peak = Math.max(peak, socket.conn.writeBuffer.length);
    if (i % 10 === 9) await sleep(1);
  }
  await sleep(200);
  return { peak, left: socket.conn.writeBuffer.length, connected: socket.connected };
};

const ROUTES = {
  '/health': () => 'ok',
  '/errors': () => errors,
  '/emit': (q) => publish(q.user ?? 'u1', Number(q.count), Number(q.gap ?? 20)),
  '/cut': (q) => proxy.cut(Number(q.ms)),
  '/drain': (q) => { drain(Number(q.batch), Number(q.every)); },
  '/flood': (q) => flood({ count: Number(q.count), size: Number(q.size), mode: q.mode }),
};

httpServer.on('request', async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const route = ROUTES[url.pathname];
  if (!route) return;
  const body = await route(Object.fromEntries(url.searchParams));
  res.end(JSON.stringify(body ?? 'ok'));
});
httpServer.listen(3000);
