// nginx까지는 HTTP/2 연결 하나, nginx에서 서버까지는 HTTP/1.1일 때 연결 수를 센다.
import http2 from 'node:http2';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const session = http2.connect('https://front', { rejectUnauthorized: false });
await Promise.all([once(session, 'connect'), once(session, 'remoteSettings')]);
console.log(`ALPN으로 고른 프로토콜\t${session.alpnProtocol}`);
console.log(`nginx가 알린 동시 스트림\t${session.remoteSettings.maxConcurrentStreams}`);

const get = () => new Promise((resolve, reject) => {
  const req = session.request({ ':path': '/?size=100&wait=300' }, { signal: AbortSignal.timeout(10_000) });
  req.on('response', (headers) => (headers[':status'] === 200
    ? resolve(headers['x-app-protocol']) : reject(new Error(`상태 ${headers[':status']}`))));
  req.on('error', reject);
  req.resume();
});

const requests = Promise.all(Array.from({ length: 20 }, get));
await sleep(150);
console.log(`요청 시작 150ms 뒤 서버에 열린 연결\t${await (await fetch('http://server:8080')).text()}`);
console.log(`서버가 받은 프로토콜\t${[...new Set(await requests)].join(', ')}`);
session.close();
