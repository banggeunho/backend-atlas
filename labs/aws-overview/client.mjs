import { Resolver, lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { get } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { judge } from './judge.mjs';

const REPEAT = 5;
const DEADLINE_MS = 8000;
const CASES = [
  { name: '상품(처음)', path: '/products?id=N' },
  { name: '상품(다시)', path: '/products?id=N' },
  { name: '차단 규칙', path: '/products?attack=1&id=N' },
  { name: '권한 없음', path: '/admin?id=N' },
  { name: '서버가 끊음', path: '/crash?id=N' },
  { name: '서버의 502', path: '/pay?id=N' },
  { name: '1.5초 처리', path: '/slow?id=N' },
  { name: '3초 처리', path: '/report?id=N' },
  { name: '이름 오타', path: '/products?id=N', host: 'typo.shop.test' },
  { name: '닫힌 포트', path: '/products?id=N', port: 81 },
];

const resolver = new Resolver({ timeout: 1000, tries: 2 });

const resolveOnce = () => {
  const known = new Map();
  return (host) => {
    if (!known.has(host)) known.set(host, resolver.resolve4(host).then(([ip]) => ip));
    return known.get(host);
  };
};

const fetchOnce = (options) =>
  new Promise((resolve, reject) => {
    const req = get({ ...options, agent: false, signal: AbortSignal.timeout(DEADLINE_MS) }, (res) => {
      res.resume();
      res.on('error', reject);
      res.on('end', () => resolve({ status: String(res.statusCode), id: res.headers['x-edge-id'] }));
    });
    req.on('error', reject);
  });

const send = async (resolve, { path, host = 'www.shop.test', port = 80 }, n) => {
  try {
    const ip = await resolve(host);
    return await fetchOnce({ host: ip, port, path: path.replace('N', n), headers: { host } });
  } catch (error) {
    return { error: error.code ?? error.name };
  }
};

const readLog = (name) => {
  const lines = readFileSync(`/logs/${name}.log`, 'utf8').trim().split('\n').filter(Boolean);
  return new Map(lines.map((line) => JSON.parse(line)).map((entry) => [entry.id, entry]));
};

const describe = (reply, logs) => {
  const [edge, lb, app] = ['edge', 'lb', 'app'].map((name) => logs[name].get(reply.id));
  return [
    reply.status ?? '없음',
    edge ? edge.cache || '-' : '없음',
    lb ? `${lb.status}/${lb.target}` : '없음',
    app?.result ?? '없음',
    judge({ ...reply, edge, lb }),
  ].join('\t');
};

const tally = (rows) => {
  const counts = new Map();
  for (const row of rows) counts.set(row, (counts.get(row) ?? 0) + 1);
  return [...counts];
};

const countDnsQueries = async (ip) => {
  const metrics = await (await fetch(`http://${ip}:9153/metrics`)).text();
  const lines = metrics.split('\n').filter((line) => line.startsWith('coredns_dns_requests_total{'));
  return lines.reduce((sum, line) => sum + Number(line.split(' ').at(-1)), 0);
};

const waitUntilReady = async (host) => {
  for (let i = 0; i < 50; i += 1) {
    const reply = await fetchOnce({ host, path: '/ready' }).catch(() => ({}));
    if (reply.status === '404') return;
    await sleep(200);
  }
  throw new Error('엣지에서 서버까지 준비되지 않음');
};

const edgeCount = () => readLog('edge').size;

const { address: dnsIp } = await lookup('dns');
resolver.setServers([dnsIp]);
await waitUntilReady('edge');
const before = { dns: await countDnsQueries(dnsIp), edge: edgeCount() };

const run = String(Date.now());
const resolve = resolveOnce();
const replies = [];
for (const item of CASES) {
  const sent = Array.from({ length: REPEAT }, (_, n) => send(resolve, item, `${run}-${n}`));
  replies.push(await Promise.all(sent));
}
await sleep(2500); // 엣지가 포기한 뒤에도 서버가 처리를 마칠 때까지

const logs = { edge: readLog('edge'), lb: readLog('lb'), app: readLog('app') };
const results = CASES.map((item, i) => ({ ...item, rows: tally(replies[i].map((reply) => describe(reply, logs))) }));
const errors = CASES.map(({ name }, i) => [name, new Set(replies[i].map((reply) => reply.error).filter(Boolean))]);
const mixed = results.filter(({ rows }) => rows.length > 1).length;
const dnsCount = (await countDnsQueries(dnsIp)) - before.dns;

console.log('요청\t사용자\t엣지\tLB\t서버\t만든 곳');
for (const { name, rows } of results) {
  for (const [row, count] of rows) console.log(`${name}${rows.length > 1 ? ` ×${count}` : ''}\t${row}`);
}
console.log(`\n경우마다 ${REPEAT}번, 결과가 갈린 경우 ${mixed}개`);
for (const [name, codes] of errors.filter(([, found]) => found.size)) console.log(`${name}: ${[...codes].join(', ')}`);
console.log(`요청 ${CASES.length * REPEAT}번, DNS 조회 ${dnsCount}번, 엣지 로그 ${edgeCount() - before.edge}줄`);
