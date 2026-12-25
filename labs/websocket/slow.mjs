import { call, open, settled, sleep } from './lib.mjs';

const mode = process.argv[2];
const socket = open('http://s1:3000', { transports: ['websocket'], reconnection: false });
await settled(socket);
let got = 0;
socket.on('bulk', () => { got += 1; });
// 소켓 읽기를 멈춰 느린 클라이언트를 만든다
socket.io.engine.transport.ws._socket.pause();
const { peak, left, connected } = await call(`http://s1:3000/flood?count=2000&size=10000&mode=${mode}`);
socket.io.engine.transport.ws._socket.resume();
// 수신 건수가 더 늘지 않을 때까지 기다린다
for (let last = -1; last !== got; await sleep(1000)) last = got;
console.log([mode, `${peak}`, `${left}`, connected ? '유지' : '끊음', `${got}/2000`].join('\t'));
socket.close();
