// 방문이 쌓인 서버에서 스냅샷을 뜨는 동안 헬스 체크가 기다린 시간과, 서버 컨테이너가 쓴 메모리의 최댓값을 잰다.
// 서버는 다른 컨테이너에 혼자 있고, 이 프로그램은 부하와 요청만 보낸다. 사용: node cost.mjs <방문 수>
import { once } from 'node:events';
import { get } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { visitMany } from './client.mjs';

const PORT = 8080;
const MIB = 2 ** 20;
const VISITOR = 'kim.minji@example.com';

const ask = async (path) => {
  const [response] = await once(get({ port: PORT, path, agent: false }), 'response');
  return Buffer.concat(await response.toArray()).toString();
};
const waitForServer = async (tries = 100) => {
  const answer = await ask('/health').catch(() => null);
  if (answer) return;
  if (tries === 0) throw new Error('서버가 뜨지 않음');
  await sleep(100);
  await waitForServer(tries - 1);
};
const mib = (bytes) => `${(bytes / MIB).toFixed(0)}MiB`;

const visits = Number(process.argv[2]);
await waitForServer();
await visitMany(PORT, visits);
await ask(`/items?id=1&visitor=${VISITOR}`);
const before = JSON.parse(await ask('/read'));
const taken = ask('/snapshot').catch((error) => error.code);
await sleep(20);
const startedAt = performance.now();
const health = await ask('/health').catch((error) => error.code);
const waited = performance.now() - startedAt;
const row = [`방문 ${visits}`, `힙 ${mib(before.heap)}`, `뜨기 전까지 최대 ${mib(before.peak)}`];
if (health !== 'ok') {
  console.log([...row, `헬스 체크 ${health}`].join('\t'));
  process.exit(0);
}
await taken;
const { peak } = JSON.parse(await ask('/read'));
console.log([...row, `뜬 뒤 최대 ${mib(peak)}`, `헬스 체크 ${waited.toFixed(0)}ms`].join('\t'));
process.exit(0);
