import { call, open, settled, sleep } from './lib.mjs';

const CLIENTS = 200;
const [label, batch, every] = process.argv.slice(2);
const sockets = Array.from({ length: CLIENTS }, () => open('http://s1:3000', { transports: ['websocket'] }));
const first = await Promise.all(sockets.map((s) => settled(s, 10_000)));

const times = [];
const reasons = new Set();
let start = 0;
for (const s of sockets) {
  s.on('disconnect', (reason) => reasons.add(reason));
  s.on('connect', () => times.push(Date.now() - start));
}
start = Date.now();
await call(`http://s1:3000/drain?batch=${batch}&every=${every}`);
await sleep(8000);

// 모든 구간은 1초
const bins = Array.from({ length: 7 }, (_, i) => times.filter((t) => Math.floor(t / 1000) === i).length);
console.log([label, `${first.filter(Boolean).length}`, `${times.length}`, `${Math.min(...times)}~${Math.max(...times)}ms`, `${Math.max(...bins)}`, [...reasons].join(',')].join('\t'));
console.log(`  1초 구간별(0~7초): ${bins.join(' ')}`);
sockets.forEach((s) => s.close());
