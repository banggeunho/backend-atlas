import { open, settled, sleep } from './lib.mjs';

const socket = open('http://lb:81', { transports: ['websocket'] });
const reasons = [];
socket.on('disconnect', (reason) => reasons.push(reason));
await settled(socket);
await sleep(10_000);
const drops = reasons.length;
console.log([`${process.env.PING_INTERVAL}ms`, '3000ms', `${drops}`, [...new Set(reasons)].join(',') || '없음'].join('\t'));
socket.close();
