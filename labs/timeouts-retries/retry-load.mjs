import { setTimeout as sleep } from 'node:timers/promises';

const REQUESTS = 100;
const hosts = ['broken', 'order', 'shop-api', 'web'];

const hits = async () => Number(await (await fetch('http://broken:3000/hits')).text());

const waitReady = async (host) => {
  for (let i = 0; i < 50; i += 1) {
    const up = await fetch(`http://${host}:3000`).then(() => true, () => false);
    if (up) return;
    await sleep(100);
  }
  throw new Error(`${host}가 준비되지 않음`);
};

for (const host of hosts) await waitReady(host);
const before = await hits();
for (let i = 0; i < REQUESTS; i += 1) await fetch('http://web:3000');
const arrived = (await hits()) - before;

console.log('위 두 층의 시도 횟수\t사용자 요청\t고장 난 서버에 도착\t배수');
console.log(`${process.env.UPPER_ATTEMPTS}\t${REQUESTS}\t${arrived}\t${arrived / REQUESTS}`);
