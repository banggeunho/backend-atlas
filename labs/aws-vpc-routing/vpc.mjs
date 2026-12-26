// VPC의 구성을 Linux의 정책 라우팅 명령으로 바꾼다. 실행은 하지 않는다.
export const VPC = '10.0.0.0/16';
export const S3 = '192.0.2.0/24';
export const IGW_IP = '169.254.0.2';

export const HOSTS = {
  'web': { ip: '10.0.0.10', subnet: 'public-a', publicIp: '203.0.113.10' },
  'web-no-ip': { ip: '10.0.0.11', subnet: 'public-a' },
  'nat-a': { ip: '10.0.0.5', subnet: 'public-a', publicIp: '203.0.113.5' },
  'nat-b': { ip: '10.0.1.5', subnet: 'public-b', publicIp: '203.0.113.6' },
  'app-a': { ip: '10.0.10.10', subnet: 'app-a' },
  'app-b': { ip: '10.0.11.10', subnet: 'app-b' },
  'app-c': { ip: '10.0.12.10', subnet: 'app-c' },
};

export const TABLES = {
  'main': {},
  'public': { '0.0.0.0/0': 'igw' },
  'private-a': { '0.0.0.0/0': 'nat-a' },
  'private-b': { '0.0.0.0/0': 'nat-b' },
};

export const ASSOCIATIONS = {
  'public-a': 'public',
  'public-b': 'public',
  'app-a': 'private-a',
  'app-b': 'private-b',
};

// 명시적으로 연결하지 않은 서브넷은 기본 라우팅 테이블을 쓴다.
export const tableOf = (subnet, associations) => associations[subnet] ?? 'main';

// 게이트웨이 엔드포인트는 고른 테이블에만 S3 경로를 더한다.
export const withEndpoint = (tables, names) =>
  Object.fromEntries(Object.entries(tables).map(([name, routes]) =>
    [name, names.includes(name) ? { ...routes, [S3]: 's3' } : routes]));

export const device = (host) => `r-${host}`;

const ADDRESSES = { igw: IGW_IP, ...Object.fromEntries(Object.entries(HOSTS).map(([name, { ip }]) => [name, ip])) };

const nextHop = (target) =>
  ADDRESSES[target] ? `via ${ADDRESSES[target]} dev ${device(target)} onlink` : `dev ${device(target)}`;

const tableCommands = (id, routes) => [
  // 없는 테이블은 비울 수 없어 먼저 한 줄을 넣는다.
  `ip route replace blackhole default metric 9999 table ${id}`,
  `ip route flush table ${id}`,
  ...Object.entries(HOSTS).map(([name, { ip }]) => `ip route add ${ip} dev ${device(name)} table ${id}`),
  // local 경로: 쓰지 않는 주소라도 VPC 범위는 밖으로 보내지 않는다.
  `ip route add blackhole ${VPC} table ${id}`,
  ...Object.entries(routes).map(([to, target]) => `ip route add ${to} ${nextHop(target)} table ${id}`),
  // 맞는 경로가 없으면 오류를 돌려주지 않고 버린다. AWS 문서에 없어 이 실험에서 정한 동작이다.
  `ip route add blackhole default metric 9999 table ${id}`,
];

export const routerCommands = ({ tables, associations }) => {
  const ids = Object.fromEntries(Object.keys(tables).map((name, i) => [name, 100 + i]));
  const rule = (from, name, i) => `ip rule add iif ${device(from)} lookup ${ids[name]} priority ${1000 + i}`;
  return [
    ...Object.entries(tables).flatMap(([name, routes]) => tableCommands(ids[name], routes)),
    ...Object.entries(HOSTS).map(([name, { subnet }], i) => rule(name, tableOf(subnet, associations), i)),
    // 밖에서 돌아온 응답은 VPC 안의 주소로만 간다.
    rule('igw', 'main', 100),
    rule('s3', 'main', 101),
  ];
};

// 인터넷 게이트웨이는 공인 IP를 가진 자원의 주소만 일대일로 바꾼다.
// 나머지를 오류 없이 버리는 것은 이 실험에서 정한 동작이다.
export const igwCommands = () => [
  ...Object.values(HOSTS).filter((h) => h.publicIp).flatMap(({ ip, publicIp }) => [
    `iptables -t nat -A PREROUTING -d ${publicIp} -j DNAT --to-destination ${ip}`,
    `iptables -t nat -A POSTROUTING -s ${ip} -j SNAT --to-source ${publicIp}`,
    `iptables -A FORWARD -s ${ip} -j ACCEPT`,
  ]),
  `iptables -A FORWARD -s ${VPC} -j DROP`,
];

export const natCommands = (ip) => [
  // 첫 규칙은 동작 없이 지나간 바이트만 센다.
  'iptables -A FORWARD',
  `iptables -t nat -A POSTROUTING -s ${VPC} -j SNAT --to-source ${ip}`,
];

export const forwardedBytes = (listing) => Number(listing.trim().split('\n')[2].trim().split(/\s+/)[1]);
