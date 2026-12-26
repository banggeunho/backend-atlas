import { API_IP, S3_IP, applyRouting, build, natBytes, request } from './net.mjs';
import { ASSOCIATIONS, HOSTS, TABLES, tableOf, withEndpoint } from './vpc.mjs';

const ROUNDS = 3;
const row = (cells) => console.log(cells.join('\t'));

const same = (name, measure) => {
  const runs = Array.from({ length: ROUNDS }, measure);
  if (new Set(runs.map(String)).size > 1) throw new Error(`${name}: 결과가 갈림 ${runs.join(' / ')}`);
  return runs[0];
};

const REACH = [
  { name: 'public-a, 공인 IP 있음', host: 'web' },
  { name: 'public-a, 공인 IP 없음', host: 'web-no-ip' },
  { name: 'app-a', host: 'app-a' },
  { name: 'app-c', host: 'app-c' },
  { name: 'app-c, 테이블 연결', host: 'app-c', associate: { 'app-c': 'private-a' } },
  { name: 'app-a, NAT쪽 경로 없음', host: 'app-a', associate: { 'public-a': 'main' } },
];

const reach = () => {
  row(['서버의 서브넷', '테이블', '결과', '밖에서 본 IP']);
  for (const { name, host, associate } of REACH) {
    const associations = { ...ASSOCIATIONS, ...associate };
    applyRouting({ tables: TABLES, associations });
    const cells = same(name, () => {
      const { result, seen } = request(host, `http://${API_IP}/0`);
      return [result, seen ?? '-'];
    });
    row([name, tableOf(HOSTS[host].subnet, associations), ...cells]);
  }
};

const FILE_MB = 100;
const ENDPOINT = [
  { name: '없음', tables: [], host: 'app-a' },
  { name: 'private-a에만', tables: ['private-a'], host: 'app-a' },
  { name: 'private-a에만', tables: ['private-a'], host: 'app-b' },
  { name: '둘 다', tables: ['private-a', 'private-b'], host: 'app-b' },
];

const s3 = () => {
  row(['엔드포인트', '서브넷', 'NAT 처리량', 'S3가 본 IP']);
  for (const { name, tables, host } of ENDPOINT) {
    applyRouting({ tables: withEndpoint(TABLES, tables), associations: ASSOCIATIONS });
    const cells = same(name, () => {
      const before = natBytes();
      const { result, seen, bytes } = request(host, `http://${S3_IP}/${FILE_MB}`);
      if (result !== '200' || bytes !== FILE_MB * 1e6) throw new Error(`내려받기 실패 ${result} ${bytes}`);
      return [`${Math.round((natBytes() - before) / 1e6)}MB`, seen];
    });
    row([name, host, ...cells]);
  }
};

const scenario = { reach, s3 }[process.argv[2] ?? 'reach'];
if (!scenario) throw new Error('사용법: node lab.mjs reach|s3');
await build();
scenario();
console.log(`\n줄마다 ${ROUNDS}번, 결과가 갈린 경우 0개`);
process.exit(0);
