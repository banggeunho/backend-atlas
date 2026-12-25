// 서버를 닫는 세 방법을 같은 조건에서 비교한다. Node.js 버전을 바꿔 가며 실행한다.
import http2 from 'node:http2';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeClosable } from './graceful.mjs';

const WATCH_MS = 3000;
const LIMIT_MS = 1000;

execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
  '-subj', '/CN=localhost', '-keyout', '/tmp/lab.key', '-out', '/tmp/lab.crt'], { stdio: 'ignore' });
const tls = { key: readFileSync('/tmp/lab.key'), cert: readFileSync('/tmp/lab.crt') };

const closeServer = (server) => new Promise((resolve) => server.close(resolve));

const METHODS = {
  'server.close()만': (server) => () => closeServer(server),
  '세션도 닫음': (server) => {
    const sessions = new Set();
    server.on('session', (s) => sessions.add(s));
    return () => {
      const closed = closeServer(server);
      sessions.forEach((s) => s.close());
      return closed;
    };
  },
  '제한 시간까지': (server) => {
    const close = makeClosable(server);
    return () => close(LIMIT_MS);
  },
};

const request = (session, path) => new Promise((resolve) => {
  try {
    const req = session.request({ ':path': path });
    req.on('error', () => {});
    req.on('close', () => resolve(req.rstCode === 0 ? '성공' : '실패'));
    req.resume();
  } catch {
    resolve('실패');
  }
});

const connect = {
  '진행 중 요청': async (port) => {
    const session = http2.connect(`https://localhost:${port}`, { rejectUnauthorized: false });
    session.on('error', () => {});
    await once(session, 'connect');
    request(session, '/300');
    return { session, end: () => session.destroy() };
  },
  '핸드셰이크 전 소켓': async (port) => {
    const socket = net.connect(port);
    socket.on('error', () => {});
    await once(socket, 'connect');
    return { end: () => socket.destroy() };
  },
};

const measure = async (prepare, kind) => {
  const server = http2.createSecureServer(tls, async (req, res) => {
    await sleep(Number(req.url.slice(1)));
    if (!res.stream.destroyed) res.end('ok');
  });
  const close = prepare(server);
  server.listen(0);
  await once(server, 'listening');
  const client = await connect[kind](server.address().port);
  let goaway = '-';
  if (client.session) {
    goaway = '없음';
    client.session.on('goaway', () => { goaway = '받음'; });
  }
  await sleep(100);
  const start = performance.now();
  const closed = close().then(() => `${((performance.now() - start) / 1000).toFixed(1)}초`);
  await sleep(50);
  const fresh = client.session ? await request(client.session, '/0') : '-';
  const took = await Promise.race([closed, sleep(WATCH_MS).then(() => '3초 넘음')]);
  client.end();
  return [goaway, fresh, took];
};

console.log(`Node.js ${process.version}`);
console.log(['남은 연결', '닫는 방법', 'GOAWAY', '새 요청', '닫히기까지'].join('\t'));
for (const kind of Object.keys(connect)) {
  for (const [name, prepare] of Object.entries(METHODS)) {
    console.log([kind, name, ...await measure(prepare, kind)].join('\t'));
  }
}
process.exit(0);
