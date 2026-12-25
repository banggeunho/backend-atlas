import { execFileSync } from 'node:child_process';

const ROOT = '/lab/certs/root.pem';
const ROOT_AND_INT = '/lab/certs/root-and-int.pem';

// [상황, 포트, 클라이언트가 NODE_EXTRA_CA_CERTS로 추가하는 파일]
const CASES = [
  ['중간 빠짐', 8441, ROOT],
  ['전체 체인', 8442, ROOT],
  ['이름 다름', 8443, ROOT],
  ['만료', 8444, ROOT],
  ['루트 모름', 8442, undefined],
  ['중간 등록', 8441, ROOT_AND_INT],
];

// NODE_EXTRA_CA_CERTS는 프로세스가 시작할 때만 읽으므로 상황마다 새로 띄운다.
const call = (port, ca) => {
  const env = { PATH: process.env.PATH, ...(ca && { NODE_EXTRA_CA_CERTS: ca }) };
  return execFileSync('node', ['/lab/call.mjs', String(port)], { env }).toString().trim();
};

console.log(`Node.js ${process.version}, OpenSSL ${process.versions.openssl}\n`);
console.log('상황\t결과');
for (const [name, port, ca] of CASES) console.log(`${name}\t${call(port, ca)}`);

const count = await (await fetch('http://api.pay.test:8080/count')).text();
console.log(`\n중간 인증서를 받으러 온 요청: ${count}번`);
