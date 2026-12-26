import net from 'node:net';
import { STOCK } from './firewall.mjs';

const TIMEOUT_MS = 2_000;
const [port, clientPort] = process.argv.slice(2).map(Number);
const print = (result) => { console.log(result); process.exit(0); };

setTimeout(() => print('시간 초과'), TIMEOUT_MS);
net.connect({ host: STOCK, port, localPort: clientPort })
  .on('connect', () => print('연결됨'))
  .on('error', (error) => print(error.code));
