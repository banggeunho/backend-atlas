import { call, open, settled, sleep } from './lib.mjs';

const emit = () => call('http://s1:3000/emit?count=5');

// 클라이언트의 연결이 끊긴 동안 발행한다
const clientGap = async (socket) => {
  await emit();
  await sleep(300);
  socket.io.engine.close();
  await emit();
  await sleep(2000);
  await emit();
};

// 서버 s2와 Redis 사이가 끊긴 동안 발행한다
const redisGap = async () => {
  await emit();
  await sleep(300);
  await call('http://s2:3000/cut?ms=3000');
  await emit();
  await sleep(4500);
  await emit();
};

const [scenario, resume] = process.argv.slice(2);
const socket = open('http://s2:3000', {
  transports: ['websocket'],
  reconnectionDelay: 1500,
  randomizationFactor: 0,
  auth: resume === 'lastId' ? { lastId: 0 } : {},
});
await settled(socket);
let closedAt;
let rejoin = '없음';
let recovered = '-';
socket.on('disconnect', () => { closedAt = Date.now(); });
socket.on('connect', () => {
  rejoin = `${((Date.now() - closedAt) / 1000).toFixed(1)}초`;
  recovered = String(Boolean(socket.recovered));
});
await ({ client: clientGap, redis: redisGap })[scenario](socket);
await sleep(1000);
const got = new Set(socket.seen);
const missing = Array.from({ length: 15 }, (_, i) => i + 1).filter((id) => !got.has(id));
const range = missing.length ? `${missing[0]}~${missing.at(-1)}(${missing.length}개)` : '없음';
console.log([scenario === 'client' ? '연결' : 'Redis', process.env.LABEL, range, rejoin, recovered].join('\t'));
socket.close();
