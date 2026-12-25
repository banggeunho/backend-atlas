import http from 'node:http';
import { TimeLimitError, download, router, row, server, serverState, setLink } from './client.mjs';

const LIMIT_MS = 10_000;
const probing = process.env.MTU_PROBING;
const cases = [
  { name: '1500, 기준', mtu: 1500 },
  { name: '1400, ICMP 허용', mtu: 1400 },
  { name: '1400, ICMP 차단', mtu: 1400, icmp: 'drop' },
  { name: '차단 + clamping', mtu: 1400, icmp: 'drop', clamp: 'on' },
];

const attempt = async (bytes, query = '') => {
  const agent = new http.Agent({ keepAlive: true });
  try {
    return `${Math.round((await download(bytes, agent, query, LIMIT_MS)).ms)}ms`;
  } catch (error) {
    if (!(error instanceof TimeLimitError)) throw error;
    return `${LIMIT_MS / 1000}초에 중단`;
  } finally {
    agent.destroy();
  }
};

const ping = async (size) => {
  const text = await server(`/ping?size=${size}`);
  if (text.includes('1 received')) return '응답';
  return text.match(/mtu\s*=\s*\d+/)?.[0] ?? '무응답';
};

const measure = async ({ name, mtu, icmp = 'allow', clamp = 'off' }) => {
  await router(`/narrow?mtu=${mtu}&icmp=${icmp}&clamp=${clamp}`);
  await server('/reset');
  const pings = [await ping(1372), await ping(1472)];
  await server('/reset');
  const small = await attempt(200);
  const large = await attempt(100_000, '?watch');
  // 상태 응답도 좁은 구간을 지나면 멈출 수 있으므로 읽기 전에 되돌린다.
  await router('/narrow?mtu=1500');
  const { samples } = await serverState();
  const last = samples.at(-1);
  row(name, small, large, last.mss, last.retrans);
  return { name, pings };
};

await setLink({ rtt: 50 });
console.log(`Node.js ${process.version}, RTT 50ms, 라우터의 MTU를 바꿈, tcp_mtu_probing=${probing}\n`);
row('라우터 MTU', '200B', '100KB', 'mss', '재전송');
const results = [];
for (const c of cases) results.push(await measure(c));

console.log('\nDF를 켠 ping, 패킷 크기별\n');
row('라우터 MTU', '1400바이트', '1500바이트');
for (const { name, pings } of results) row(name, ...pings);
