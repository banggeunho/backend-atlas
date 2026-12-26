import net from 'node:net';
import { createInterface } from 'node:readline';
import { PORT, STOCK } from './firewall.mjs';

const TIMEOUT_MS = 2_000;
const socket = net.connect(PORT, STOCK, () => console.log('open'));

createInterface({ input: process.stdin }).on('line', () => {
  const timer = setTimeout(() => console.log('응답 없음'), TIMEOUT_MS);
  socket.once('data', () => {
    clearTimeout(timer);
    console.log('계속됨');
  });
  socket.write('ping');
});
