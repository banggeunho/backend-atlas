// 함께 띄운 로그 수집기를 흉내 낸다. HOLD MiB를 채워 들고 있기만 한다.
import { readFileSync } from 'node:fs';

const MiB = 1 << 20;
const ownMiB = () => Number(/^RssAnon:\s+(\d+)/m.exec(readFileSync('/proc/self/status', 'utf8'))[1]) / 1024;
const target = Number(process.env.HOLD ?? 100);
const held = [];
while (ownMiB() < target) held.push(Buffer.alloc(MiB, 1));
console.log(JSON.stringify({ collectorMiB: Math.round(ownMiB()), blocks: held.length }));
setInterval(() => { if (!held.length) throw new Error('들고 있을 것이 없음'); }, 1000);
