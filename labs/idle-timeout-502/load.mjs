import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const { LB = 'http://lb:8080', CENTER_MS = '2000' } = process.env;
const CLIENTS = 400;
const ROUNDS = 6;
const SPREAD_MS = 80;
const BUCKET_MS = 20;

const send = () =>
  new Promise((resolve) => {
    const req = http.request(LB, { method: 'POST', agent: false }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', () => resolve('client-error'));
    req.end('x');
  });

const buckets = new Map();
const record = (gap, code) => {
  const key = Math.floor(gap / BUCKET_MS) * BUCKET_MS;
  const row = buckets.get(key) ?? {};
  row[code] = (row[code] ?? 0) + 1;
  buckets.set(key, row);
};

const client = async (index) => {
  await send();
  const gap = Number(CENTER_MS) - SPREAD_MS + (index / CLIENTS) * SPREAD_MS * 2;
  await sleep(gap);
  record(gap, await send());
};

for (let round = 0; round < ROUNDS; round += 1) {
  await Promise.all(Array.from({ length: CLIENTS }, (_, i) => client(i)));
}

console.log('요청 사이 대기(ms)\t200\t502');
const total = { 200: 0, 502: 0 };
for (const [key, row] of [...buckets].sort(([a], [b]) => a - b)) {
  total[200] += row[200] ?? 0;
  total[502] += row[502] ?? 0;
  console.log(`${key}~${key + BUCKET_MS}\t${row[200] ?? 0}\t${row[502] ?? 0}`);
}
console.log(`합계\t${total[200]}\t${total[502]}`);
