// 본문의 "재시작 없이 인증서 교체" 코드. 현재 폴더의 shop.key, fullchain.pem을 읽는다.
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import https from 'node:https';

const HOST = 'api.pay.test';
const handler = (_req, res) => res.end('ok');

const load = () => ({
  key: readFileSync('shop.key'),
  cert: readFileSync('fullchain.pem'),
});
const check = (cert) => {
  const leaf = new X509Certificate(cert);
  const now = Date.now();
  if (!leaf.checkHost(HOST) ||
      now < Date.parse(leaf.validFrom) ||
      now > Date.parse(leaf.validTo))
    throw new Error('이름이나 기간 오류');
};
const server = https.createServer(load(), handler);
process.on('SIGHUP', () => {
  try {
    const next = load();
    check(next.cert);
    server.setSecureContext(next);
    console.log('교체함');
  } catch (error) {
    console.log('교체 실패', error.message);
  }
});
server.listen(9443, () => console.log('준비'));
