// VPC와 연결을 Linux 명령으로 바꾼다. 실행은 하지 않는다.
export const VPCS = {
  shop: { cidr: '10.0.0.0/16', peerIp: '169.254.1.1', natIp: '203.0.113.5' },
  stock: { cidr: '10.1.0.0/16', peerIp: '169.254.1.2', natIp: '203.0.113.6' },
  point: { cidr: '10.0.0.0/16', peerIp: '169.254.1.3' },
};

export const HOSTS = {
  'shop-app': { vpc: 'shop', ip: '10.0.10.10', serves: '쇼핑몰 주문' },
  'shop-item': { vpc: 'shop', ip: '10.0.20.30', serves: '쇼핑몰 상품' },
  'stock-api': { vpc: 'stock', ip: '10.1.20.30', serves: '물류 재고' },
  'point-api': { vpc: 'point', ip: '10.0.20.30', serves: '포인트 API' },
  'point-batch': { vpc: 'point', ip: '10.0.40.30', serves: '포인트 정산' },
  'point-nlb': { vpc: 'point', ip: '10.0.30.5' },
  'point-vpce': { vpc: 'shop', ip: '10.0.10.50' },
  'secret-vpce': { vpc: 'shop', ip: '10.0.10.60' },
};

export const SECRET = { name: 'secretsmanager.ap-northeast-2.amazonaws.com', publicIp: '203.0.113.50' };
export const RESOLVER = '169.254.169.253';

export const router = (vpc) => `vpc-${vpc}`;
export const peerDevice = (to) => `peer-${to}`;

// 피어링은 두 VPC 라우터를 잇는 선 하나다. 경로는 적은 쪽에만 생긴다.
// 라우터는 자기 VPC의 서버로 가는 /32 경로를 가장 먼저 쓴다. 서버가 없는 IP는 아래 localRoutes가 버린다.
export const peeringRoutes = (a, b, sides) =>
  sides.map((from) => {
    const to = from === a ? b : a;
    return { ns: router(from), command: `ip route replace ${VPCS[to].cidr} via ${VPCS[to].peerIp} dev ${peerDevice(to)} onlink metric 100` };
  });

export const localRoutes = (vpc) => [
  // AWS의 local 경로처럼, 서버가 없는 주소라도 VPC 범위는 피어링으로 보내지 않는다.
  `ip route add blackhole ${VPCS[vpc].cidr} metric 10`,
  // 맞는 경로가 없으면 오류를 돌려주지 않고 버린다. 이 실험에서 정한 동작이다.
  'ip route add blackhole default metric 9999',
];

// 이름 하나를 VPC마다 어떤 IP로 답할지 정한다.
export const answerFor = (vpc, { privateDns = false, sharedZone = false }) => {
  const isPrivate = sharedZone || (privateDns && vpc === 'shop');
  return isPrivate ? HOSTS['secret-vpce'].ip : SECRET.publicIp;
};

export const endpointRules = (allowed) => [
  'iptables -F INPUT',
  ...allowed.map((cidr) => `iptables -A INPUT -i eth0 -s ${cidr} -p tcp --dport 80 -j ACCEPT`),
  'iptables -A INPUT -i eth0 -p tcp --dport 80 -j DROP',
];

export const pathOf = (seen) => (seen.startsWith('203.0.113.') ? 'NAT' : '엔드포인트');
