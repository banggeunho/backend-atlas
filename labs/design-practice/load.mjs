import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const RATE = 750;
const SECONDS = 10;
const TOTAL = RATE * SECONDS;
const CALLER_TIMEOUT_MS = 1200;
const SERVERS = [
  ['무제한', 'open'],
  ['무제한+확인', 'deadline'],
  ['125개+확인', 'gated'],
];

const agent = new http.Agent({ keepAlive: true });

const call = (host, path, method, signal) =>
  new Promise((resolve, reject) => {
    const headers = { 'x-timeout-ms': String(CALLER_TIMEOUT_MS - 50) };
    const req = http.request({ host, port: 3000, path, method, agent, signal, headers });
    req.on('error', reject);
    req.on('response', (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
    });
    req.end();
  });

const KIND = { 202: 'ok', 503: 'refused' };
const order = async (host) => {
  const started = performance.now();
  const kind = await call(host, '/api/orders', 'POST', AbortSignal.timeout(CALLER_TIMEOUT_MS)).then(
    (r) => KIND[r.status] ?? 'other',
    (e) => (e.name === 'AbortError' || e.name === 'TimeoutError' ? 'timeout' : 'other'),
  );
  return { kind, ms: performance.now() - started };
};

// 응답을 기다리지 않고 정한 속도로 계속 보낸다
const sendAll = async (host) => {
  const started = performance.now();
  const sent = [];
  while (sent.length < TOTAL) {
    const due = Math.min(TOTAL, Math.floor(((performance.now() - started) / 1000) * RATE));
    while (sent.length < due) sent.push(order(host));
    await sleep(5);
  }
  return Promise.all(sent);
};

const stats = async (host) =>
  JSON.parse((await call(host, '/stats', 'GET', AbortSignal.timeout(5000))).body);

// 처리 중이거나 줄에 남은 일이 없을 때까지 기다린다
const settle = async (host, idle = 0) => {
  const now = await stats(host);
  const quiet = now.running + now.waiting === 0 ? idle + 1 : 0;
  if (quiet === 2) return now.worked;
  await sleep(200);
  return settle(host, quiet);
};

const p50 = (list) => {
  if (!list.length) return '-';
  const sorted = list.map((r) => r.ms).sort((a, b) => a - b);
  return `${Math.round(sorted[Math.floor(sorted.length / 2)])}ms`;
};

console.log(`Node.js ${process.version}, 초당 ${RATE}건을 ${SECONDS}초, 호출 타임아웃 ${CALLER_TIMEOUT_MS}ms`);
console.log('대기열\t성공\t거절\t타임아웃\t기타\t처리\t실패 뒤 처리');
const waits = [];
for (const [label, host] of SERVERS) {
  const before = await settle(host);
  const results = await sendAll(host);
  const worked = (await settle(host)) - before;
  const of = (kind) => results.filter((r) => r.kind === kind);
  const ok = of('ok');
  console.log([label, ok.length, of('refused').length, of('timeout').length, of('other').length, worked, worked - ok.length].join('\t'));
  waits.push([label, p50(ok), p50(results.filter((r) => r.kind !== 'ok'))]);
}
console.log('\n대기열\t성공 p50\t실패 확인 p50');
waits.forEach((w) => console.log(w.join('\t')));
