import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { capture } from './capture.mjs';
import { within } from './limit.mjs';
import { PAY, SHOP, build, inside, nextHop, reset, runIn } from './network.mjs';

const PORT = 8080;
const LIMIT_MS = 15_000;
const STATELESS = [
  `iptables -A FORWARD -p tcp --dport ${PORT} -j ACCEPT`,
  'iptables -A FORWARD -j DROP',
];
const STATEFUL = ['iptables -A FORWARD -m conntrack --ctstate ESTABLISHED -j ACCEPT', ...STATELESS];
const inRouter = (rules) => () => rules.forEach((rule) => runIn('router', rule));

const CASES = [
  { name: '정상', set: () => {}, connected: true },
  { name: '요청 경로가 틀림', set: () => runIn('shop', 'ip route add 10.0.2.0/24 via 10.0.1.254'), connected: false },
  { name: '응답 경로가 틀림', set: () => runIn('pay', 'ip route add 10.0.0.0/16 via 10.0.2.254'), connected: false },
  { name: 'stateless 방화벽, 응답 규칙 없음', set: inRouter(STATELESS), connected: false },
  { name: 'stateful 방화벽, 기존 연결의 응답 허용', set: inRouter(STATEFUL), connected: true },
  { name: 'NAT', set: inRouter(['iptables -t nat -A POSTROUTING -o eth2 -j MASQUERADE']), connected: true },
];

const start = (ns, file, ...args) => {
  const [command, ...rest] = [...inside(ns), 'node', file, ...args];
  const child = spawn(command, rest, { stdio: ['ignore', 'pipe', 'inherit'] });
  child.lines = [];
  child.stdout.on('data', (chunk) => child.lines.push(...chunk.toString().trim().split('\n')));
  return child;
};

const count = (packets, flags) => packets.filter((p) => p.flags === flags).length;
const summary = (packets) => `SYN ${count(packets, 'SYN')}개, SYN+ACK ${count(packets, 'SYN+ACK')}개`;
const synReceived = () => runIn('pay', 'ss -Htan state syn-recv').split('\n');
// 앞 상황에서 남은 연결을 빼려고 이번에 잡힌 클라이언트 포트만 센다.
const countOf = (rows, packets) => {
  const ports = new Set(packets.map((p) => p.clientPort));
  return rows.filter((row) => ports.has(Number(row.split(':').at(-1)))).length;
};

const listen = async () => {
  const server = start('pay', 'listen.mjs', String(PORT));
  await within(5000, '서버 시작', once(server.stdout, 'data'));
  server.lines.length = 0;
  return server;
};

const run = async ({ set }) => {
  reset();
  set();
  const server = await listen();
  const options = (ns) => ({ runIn: inside(ns), mayBeEmpty: true });
  const [shop, pay] = await Promise.all(['shop', 'pay'].map((ns) => capture(PORT, options(ns))));
  const dial = start('shop', 'dial.mjs', PAY, String(PORT));
  const closed = once(dial, 'close');
  await sleep(1500);
  const rows = synReceived();
  await within(LIMIT_MS, '연결 시도', closed);
  await sleep(200);
  server.kill('SIGKILL');
  const [shopPackets, payPackets] = [await shop.stop(), await pay.stop()];
  return {
    result: dial.lines[0],
    shop: shopPackets,
    pay: payPackets,
    waiting: countOf(rows, payPackets),
    source: server.lines[0],
    hops: [nextHop('shop', PAY), nextHop('pay', SHOP)],
  };
};

const report = ({ name, connected }, r) => {
  console.log(`\n[${name}]\n결과: ${r.result}`);
  console.log(`쇼핑몰: ${summary(r.shop)}`);
  console.log(`결제: ${summary(r.pay)}`);
  console.log(`결제의 SYN-RECV: ${r.waiting}개`);
  console.log(`다음 장비: 요청 ${r.hops[0]}\n           응답 ${r.hops[1]}`);
  if (r.source) console.log(`결제가 본 출발지: ${r.source}`);
  if (r.result.startsWith('연결됨') !== connected) throw new Error(`${name}: 예상과 다른 결과`);
};

build();
console.log(`Node.js ${process.version}, 쇼핑몰 ${SHOP}, 결제 ${PAY}`);
for (const item of CASES) report(item, await run(item));
process.exit(0);
