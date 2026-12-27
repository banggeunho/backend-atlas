import dgram from 'node:dgram';
import { once } from 'node:events';
import { lookup } from 'node:dns/promises';
import { stat } from 'node:fs/promises';

const DELAY_MS = 300;
const HEADER = 12;
const LOOKUPS = 6;

// 물은 이름과 상관없이 192.0.2.1을 0.3초 뒤에 답하는 DNS 서버. 이 컨테이너 안에서만 쓴다.
const answer = (query) => {
  const question = query.subarray(HEADER, query.indexOf(0, HEADER) + 5);
  const header = Buffer.from([query[0], query[1], 0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0]);
  const record = Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4, 192, 0, 2, 1]);
  return Buffer.concat([header, question, record]);
};
const server = dgram.createSocket('udp4');
server.on('message', (query, peer) => setTimeout(() => server.send(answer(query), peer.port, peer.address), DELAY_MS));
server.bind(53, '127.0.0.1');
await once(server, 'listening');

const startedAt = performance.now();
const finish = async (name, work) => {
  await work();
  return `${name}\t${(performance.now() - startedAt).toFixed(0)}ms`;
};
const lookups = Array.from({ length: LOOKUPS }, (_, i) => finish(`${i + 1}번째 조회`, () => lookup(`host${i}.example.test`, { family: 4 })));
const file = finish('함께 맡긴 파일 확인', () => stat('.'));
console.log((await Promise.all([...lookups, file])).join('\n'));
server.close();
