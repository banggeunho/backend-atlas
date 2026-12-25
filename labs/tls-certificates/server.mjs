import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';

const read = (name) => readFileSync(`/lab/certs/${name}`);

// [포트, 개인 키, 서버가 보내는 인증서 파일]
const SITES = [
  [8441, 'good.key', 'good.pem'],
  [8442, 'good.key', 'good-fullchain.pem'],
  [8443, 'wrong.key', 'wrong-fullchain.pem'],
  [8444, 'expired.key', 'expired-fullchain.pem'],
];

for (const [port, key, cert] of SITES) {
  https
    .createServer({ key: read(key), cert: read(cert) }, (_req, res) => res.end('ok'))
    .listen(port);
}

// 인증서의 AIA 주소. 클라이언트가 중간 인증서를 받으러 오는지 센다.
let aiaRequests = 0;
http
  .createServer((req, res) => {
    if (req.url === '/count') return res.end(String(aiaRequests));
    if (req.url !== '/int.crt') return res.writeHead(404).end();
    aiaRequests += 1;
    res.end(read('int.pem'));
  })
  .listen(8080);
