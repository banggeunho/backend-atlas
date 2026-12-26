import { build, call, setEndpointAccess, setNames, setPeering } from './net.mjs';
import { HOSTS, SECRET, VPCS, pathOf } from './vpc.mjs';

const ROUNDS = 3;
const row = (cells) => console.log(cells.join('\t'));

const same = (name, measure) => {
  const runs = Array.from({ length: ROUNDS }, measure);
  if (new Set(runs.map(String)).size > 1) throw new Error(`${name}: 결과가 갈림 ${runs.join(' / ')}`);
  return runs[0];
};

const ROUTES = [
  { name: '물류, 경로 없음', from: 'shop-app', to: 'stock-api', peer: 'stock', sides: [] },
  { name: '물류, 쇼핑몰 쪽만', from: 'shop-app', to: 'stock-api', peer: 'stock', sides: ['shop'] },
  { name: '물류, 양쪽', from: 'shop-app', to: 'stock-api', peer: 'stock', sides: ['shop', 'stock'] },
  { name: '포인트, 같은 IP 있음', from: 'shop-app', to: 'point-api', peer: 'point', sides: ['shop', 'point'] },
  { name: '포인트, 같은 IP 없음', from: 'shop-app', to: 'point-batch', peer: 'point', sides: ['shop', 'point'] },
  { name: '포인트, 엔드포인트', from: 'shop-app', to: 'point-vpce', peer: 'point', sides: [] },
  { name: '포인트에서 쇼핑몰 IP로', from: 'point-api', to: 'shop-app', peer: 'point', sides: [] },
];

const overlap = () => {
  row(['보낼 곳, 경로', '목적지 IP', '답한 서버', '서버가 본 IP']);
  for (const { name, from, to, peer, sides } of ROUTES) {
    setPeering('shop', peer, sides);
    const cells = same(name, () => {
      const { ip, name: server, seen, error } = call(from, HOSTS[to].ip);
      return [ip, server ?? error, seen ?? '-'];
    });
    row([name, ...cells]);
  }
};

const BOTH = [VPCS.shop.cidr, VPCS.stock.cidr];
const NAMES = [
  { name: '엔드포인트만', from: 'shop-app', dns: {}, allowed: BOTH },
  { name: '프라이빗 DNS, 규칙 없음', from: 'shop-app', dns: { privateDns: true }, allowed: [] },
  { name: '프라이빗 DNS', from: 'shop-app', dns: { privateDns: true }, allowed: BOTH },
  { name: '프라이빗 DNS', from: 'stock-api', dns: { privateDns: true }, allowed: BOTH },
  { name: '직접 만든 영역', from: 'stock-api', dns: { sharedZone: true }, allowed: BOTH },
];
const PLACE = { 'shop-app': '쇼핑몰', 'stock-api': '물류' };

const names = async () => {
  setPeering('shop', 'stock', ['shop', 'stock']);
  row(['설정', '서버', '이름의 IP', '지난 길']);
  for (const { name, from, dns, allowed } of NAMES) {
    await setNames(dns);
    setEndpointAccess(allowed);
    const cells = same(name, () => {
      const { ip, seen, error } = call(from, SECRET.name);
      return [ip, error ?? pathOf(seen)];
    });
    row([name, PLACE[from], ...cells]);
  }
};

const scenario = { overlap, names }[process.argv[2] ?? 'overlap'];
if (!scenario) throw new Error('사용법: node lab.mjs overlap|names');
await build();
await scenario();
console.log(`\n줄마다 ${ROUNDS}번, 결과가 갈린 경우 0개`);
process.exit(0);
