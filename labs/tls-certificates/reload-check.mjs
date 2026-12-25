// 잘못된 파일을 넣고 SIGHUP을 보낸 뒤, 서버가 어떤 인증서로 응답하는지 본다.
import { spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import tls from 'node:tls';

const cert = (name) => `/lab/certs/${name}`;
const dir = mkdtempSync(join(tmpdir(), 'reload-'));
const put = (key, chain) => {
  copyFileSync(cert(`${key}.key`), join(dir, 'shop.key'));
  copyFileSync(cert(`${chain}-fullchain.pem`), join(dir, 'fullchain.pem'));
};

// [상황, 파일을 바꾸는 방법]
const CASES = [
  ['파일 없음', () => rmSync(join(dir, 'fullchain.pem'))],
  ['깨진 파일', () => writeFileSync(join(dir, 'fullchain.pem'), 'x')],
  ['키 불일치', () => put('wrong', 'good')],
  ['이름 다름', () => put('wrong', 'wrong')],
  ['만료', () => put('expired', 'expired')],
  ['정상 새 인증서', () => put('renewed', 'renewed')],
];

const served = () =>
  new Promise((resolve, reject) => {
    const socket = tls.connect(
      { port: 9443, servername: 'api.pay.test', ca: readFileSync(cert('root.pem')) },
      () => {
        resolve(socket.getPeerX509Certificate().serialNumber);
        socket.end();
      },
    );
    socket.on('error', reject);
  });

const serialOf = (name) => new X509Certificate(readFileSync(cert(`${name}.pem`))).serialNumber;
const nameOf = (serial) => ['good', 'renewed'].find((n) => serialOf(n) === serial) ?? '다른 인증서';

put('good', 'good');
const server = spawn('node', ['/lab/reload-server.mjs'], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
await lines.next();

console.log('상황\t서버 기록\t응답 인증서');
for (const [label, change] of CASES) {
  change();
  server.kill('SIGHUP');
  const { value } = await lines.next();
  console.log(`${label}\t${value.split(' ').slice(0, 2).join(' ')}\t${nameOf(await served())}`);
}
server.kill();
await once(server, 'exit');
rmSync(dir, { recursive: true });
