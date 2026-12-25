import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Server } from 'socket.io';
import { io } from 'socket.io-client';
import { drop } from './guards.mjs';

// 읽기를 멈춘 클라이언트에게 대기 패킷이 쌓일 때까지 보낸다
const stuck = async (t) => {
  const httpServer = http.createServer();
  const server = new Server(httpServer);
  httpServer.listen(0);
  await once(httpServer, 'listening');
  const connected = once(server, 'connection');
  const client = io(`http://127.0.0.1:${httpServer.address().port}`, { transports: ['websocket'], reconnection: false });
  const [socket] = await connected;
  await new Promise((r) => (client.connected ? r() : client.once('connect', r)));
  const clientTcp = client.io.engine.transport.ws._socket;
  clientTcp.pause();
  const payload = 'x'.repeat(100_000);
  for (let i = 0; i < 400; i += 1) {
    socket.emit('bulk', payload);
    if (i % 10 === 9) await sleep(1);
  }
  const ws = socket.conn.transport.socket;
  const tcp = ws._socket;
  t.after(() => { tcp.destroy(); clientTcp.destroy(); client.close(); server.close(); });
  assert.ok(socket.conn.writeBuffer.length > 0);
  return { socket, ws, tcp };
};

test('close()는 대기 패킷을 다 보낼 때까지 닫지 않는다', async (t) => {
  const { socket } = await stuck(t);
  socket.conn.close();
  await sleep(1000);
  assert.equal(socket.conn.readyState, 'closing');
  assert.ok(socket.conn.writeBuffer.length > 0);
});

test('close(true)는 대기 패킷은 버리지만 TCP 연결과 ws 버퍼는 남긴다', async (t) => {
  const { socket, ws, tcp } = await stuck(t);
  socket.conn.close(true);
  assert.equal(socket.connected, false);
  await sleep(1000);
  assert.equal(socket.conn.writeBuffer.length, 0);
  assert.equal(tcp.destroyed, false);
  assert.ok(ws.bufferedAmount > 0);
});

test('drop은 TCP 연결까지 바로 닫는다', async (t) => {
  const { socket, tcp } = await stuck(t);
  drop(socket);
  assert.equal(tcp.destroyed, true);
  assert.equal(socket.connected, false);
});
