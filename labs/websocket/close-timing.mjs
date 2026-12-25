// close(true)만 했을 때 TCP 연결이 언제 닫히는지 재는 확인용
import { once } from 'node:events';
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { Server } from 'socket.io';
import { io } from 'socket.io-client';

const httpServer = http.createServer();
const server = new Server(httpServer);
httpServer.listen(0);
await once(httpServer, 'listening');
const connected = once(server, 'connection');
const client = io(`http://127.0.0.1:${httpServer.address().port}`, { transports: ['websocket'], reconnection: false });
const [socket] = await connected;
await sleep(200);
client.io.engine.transport.ws._socket.pause();
for (let i = 0; i < 400; i += 1) socket.emit('bulk', 'x'.repeat(100_000));
await sleep(200);
const tcp = socket.conn.transport.socket._socket;
const start = Date.now();
socket.conn.close(true);
await once(tcp, 'close');
console.log(`close(true) 뒤 TCP가 닫히기까지 ${((Date.now() - start) / 1000).toFixed(1)}초`);
process.exit(0);
