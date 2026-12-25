import { createServer } from 'node:net';

const server = createServer((socket) => {
  socket.on('error', () => {});
  console.log(socket.remoteAddress);
  socket.resume();
});
server.listen(Number(process.argv[2]), '0.0.0.0', () => console.log('준비'));
