import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { CUT_AFTER_MS, PORTS } from './ports.mjs';

const dropPackets = (port, from = []) =>
  execFileSync('iptables', ['-A', 'INPUT', '-p', 'tcp', '--dport', String(port), ...from, '-j', 'DROP']);

const listen = async (port, onSocket) => {
  const server = createServer(onSocket).listen(port, '0.0.0.0');
  await once(server, 'listening');
};

const resetOnRequest = (socket) => socket.once('data', () => socket.resetAndDestroy());
const closeAtOnce = (socket) => socket.destroy();
const answerAndClose = (socket) => {
  socket.on('error', () => {});
  socket.end('ok');
};

// 다시 실행해도 새 연결은 맺어지도록 이 연결의 패킷만 버린다.
const cutLater = (socket) => {
  const from = ['-s', socket.remoteAddress, '--sport', String(socket.remotePort)];
  socket.on('error', () => {});
  setTimeout(() => dropPackets(PORTS.halfOpen, from), CUT_AFTER_MS);
};

await listen(PORTS.dropped, () => {});
await listen(PORTS.reset, resetOnRequest);
await listen(PORTS.closed, closeAtOnce);
await listen(PORTS.halfOpen, cutLater);
await listen(PORTS.answered, answerAndClose);
dropPackets(PORTS.dropped);
writeFileSync('/tmp/ready', '');
