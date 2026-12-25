import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const { LB = 'http://lb:8080', CENTER_MS = '2000' } = process.env;
const CLIENTS = 400;
const ROUNDS = 6;
const SPREAD_MS = 80;
const BUCKET_MS = 20;
const REQUEST_LIMIT_MS = 5000;
const READY_LIMIT_MS = 30000;

// 상태 코드나 실패 종류를 돌려준다. 실패해도 멈추지 않고 집계에 남긴다.
const send = () =>
  new Promise((resolve) => {
    const signal = AbortSignal.timeout(REQUEST_LIMIT_MS);
    const failAs = (kind) => () => resolve(signal.aborted ? '제한 시간 초과' : kind);
    const req = http.request(LB, { method: 'POST', agent: false, signal }, (res) => {
      res.on('error', failAs('응답 수신 오류'));
      res.on('end', () => resolve(String(res.statusCode)));
      res.resume();
    });
    req.on('error', failAs('요청 오류'));
    req.end('x');
  });

const waitUntilReady = async () => {
  const deadline = Date.now() + READY_LIMIT_MS;
  while ((await send()) !== '200') {
    if (Date.now() > deadline) throw new Error('프록시를 거친 200 응답을 확인하지 못했다');
    await sleep(200);
  }
};

const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const summary = (map) => [...map].map(([key, n]) => `${key} ${n}건`).join(', ');

const first = new Map();
const second = new Map();
const buckets = new Map();

const client = async (index) => {
  const opened = await send();
  count(first, opened);
  if (opened !== '200') return;
  const gap = Number(CENTER_MS) - SPREAD_MS + (index / CLIENTS) * SPREAD_MS * 2;
  await sleep(gap);
  const result = await send();
  count(second, result);
  const bucket = Math.floor(gap / BUCKET_MS) * BUCKET_MS;
  if (!buckets.has(bucket)) buckets.set(bucket, new Map());
  count(buckets.get(bucket), result);
};

await waitUntilReady();
for (let round = 0; round < ROUNDS; round += 1) {
  await Promise.all(Array.from({ length: CLIENTS }, (_, i) => client(i)));
}

console.log(`첫 요청: ${summary(first)}`);
console.log(`두 번째 요청: ${summary(second)}`);
const kinds = [...new Set(['200', '502', ...second.keys()])];
console.log(['요청 사이 대기(ms)', ...kinds].join('\t'));
for (const [bucket, results] of [...buckets].sort(([a], [b]) => a - b)) {
  console.log([`${bucket}~${bucket + BUCKET_MS}`, ...kinds.map((k) => results.get(k) ?? 0)].join('\t'));
}
