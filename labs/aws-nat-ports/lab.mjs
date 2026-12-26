import { build, send, setNat, startPayment } from './net.mjs';
import { NAT_IPS, PAYMENT, SHIPPING } from './nat.mjs';

const PORTS = 55;
const IDLE_MS = 2_800;
const REPLY_MS = 200;
const SLOW_MS = 3_000;
const PORTS_SECONDS = 15;
const SLOW_SECONDS = 10;
// SYN을 다시 보내는 1초보다 짧게 두어 한 번에 맺지 못하면 실패로 센다.
const CONNECT_MS = 900;

const row = (cells) => console.log(cells.join('\t'));
const percent = (part, whole) => `${Math.round((100 * part) / whole)}%`;
let nextPort = 8_001;

// 앞 줄의 연결이 섞이지 않게 줄마다 다른 포트의 서버를 새로 띄운다.
const measure = async ({ ips = 1, ports = PORTS, replyMs = REPLY_MS, hosts = [PAYMENT], perSecond = 20, seconds, ...plan }) => {
  const port = nextPort;
  nextPort += 1;
  setNat({ ips: NAT_IPS.slice(0, ips), ports });
  const stop = await startPayment({ port, replyMs, idleMs: IDLE_MS });
  const result = await send({ hosts, port, perSecond, seconds, connectMs: CONNECT_MS, ...plan });
  await stop();
  if (result.error) throw new Error(`예상하지 못한 오류 ${result.error}건`);
  return result;
};

const PORT_CASES = [
  { name: '매번 새로, 초당 12건', agent: 'perRequest', perSecond: 12 },
  { name: '매번 새로, 초당 20건', agent: 'perRequest' },
  { name: '결제 20건과 배송 2건', agent: 'perRequest', perSecond: 22, hosts: [...Array(10).fill(PAYMENT), SHIPPING] },
  { name: '결제와 배송 10건씩', agent: 'perRequest', hosts: [PAYMENT, SHIPPING] },
  { name: '초당 20건, NAT의 IP 2개', agent: 'perRequest', ips: 2 },
  { name: '답을 받으면 닫기', agent: 'closing' },
  { name: '하나를 같이 쓰기', agent: 'shared' },
];

const showPercent = (value) => (value === undefined ? '-' : `${value}%`);

const ports = async () => {
  row(['방식', '열린 연결', '결제 실패', '배송 실패']);
  for (const { name, ...plan } of PORT_CASES) {
    const { maxOpen, failedPercent } = await measure({ seconds: PORTS_SECONDS, ...plan });
    row([name, `${maxOpen}개`, ...[PAYMENT, SHIPPING].map((host) => showPercent(failedPercent[host]))]);
  }
  console.log(`\n줄마다 ${PORTS_SECONDS}초 동안 보냄`);
};

const MANY_PORTS = 10_000;
const SLOW_CASES = [
  { name: '0.2초, 상한 10', options: { maxSockets: 10 }, replyMs: REPLY_MS },
  { name: '3초, 상한 없음', options: {} },
  { name: '3초, 상한 10', options: { maxSockets: 10 } },
  { name: '3초, 상한 10, 1초만 대기', options: { maxSockets: 10 }, waitMs: 1_000 },
];

const slow = async () => {
  row(['응답과 설정', '연결', '처리 중 요청', '포기', '최장']);
  for (const { name, ...plan } of SLOW_CASES) {
    const { maxOpen, maxActive, waited, total, slowestMs } = await measure({ seconds: SLOW_SECONDS, agent: 'shared', replyMs: SLOW_MS, ports: MANY_PORTS, ...plan });
    row([name, `${maxOpen}개`, `${maxActive}개`, percent(waited, total), `${(slowestMs / 1_000).toFixed(1)}초`]);
  }
  console.log(`\n줄마다 ${SLOW_SECONDS}초 동안 보냄`);
};

const scenario = { ports, slow }[process.argv[2] ?? 'ports'];
if (!scenario) throw new Error('사용법: node lab.mjs ports|slow');
build();
await scenario();
process.exit(0);
