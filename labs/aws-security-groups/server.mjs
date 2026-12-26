import net from 'node:net';
import { PORT, STOCK } from './firewall.mjs';

// 받은 데이터를 그대로 돌려준다.
net.createServer((socket) => socket.on('error', () => {}).pipe(socket)).listen(PORT, STOCK, () => console.log('ready'));
