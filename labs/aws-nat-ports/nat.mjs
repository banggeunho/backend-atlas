// NAT가 바꿔 쓸 출발 IP와 포트를 iptables 규칙으로 만든다. 실행은 하지 않는다.
export const APP = '10.0.10.11';
export const PAYMENT = '198.51.100.10';
export const SHIPPING = '198.51.100.20';
export const NAT_IPS = ['10.0.0.5', '10.0.0.6'];

const FIRST_PORT = 20_000;

// IP가 여럿이면 새 연결마다 번갈아 고른다. AWS는 흐름의 해시로 고르지만, 여기서는 결과를 비교하기 쉽게 고르게 나눈다.
const turn = (index, count) => (index === count - 1 ? '' : ` -m statistic --mode nth --every ${count - index} --packet 0`);

export const toCommands = ({ ips, ports }) => [
  'iptables -t nat -F POSTROUTING',
  ...ips.map((ip, i) => `iptables -t nat -A POSTROUTING -s ${APP} -p tcp${turn(i, ips.length)} -j SNAT --to-source ${ip}:${FIRST_PORT}-${FIRST_PORT + ports - 1}`),
];
