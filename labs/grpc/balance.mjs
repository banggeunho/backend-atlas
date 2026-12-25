// 구성마다 새 프로세스로 실행해, 앞 구성의 연결이 섞이지 않게 한다.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { callMany, connect, countByServer, createClient, roundRobin } from './stock.mjs';

const own = { 'grpc.use_local_subchannel_pool': 1 };

// [구성, 대상, 옵션, Client 수]
const cases = [
  ['L4, pick_first', 'dns:///proxy:7000', {}, 1],
  ['L4, round_robin', 'dns:///proxy:7000', roundRobin, 1],
  ['L4, Client 3개', 'dns:///proxy:7000', {}, 3],
  ['L4, 3개·풀 분리', 'dns:///proxy:7000', own, 3],
  ['DNS, pick_first', 'dns:///server:50051', {}, 1],
  ['DNS, round_robin', 'dns:///server:50051', roundRobin, 1],
  ['L7, 재사용 없음', 'dns:///proxy:8000', {}, 1],
  ['L7, 연결 재사용', 'dns:///proxy:8001', {}, 1],
];

// 이 컨테이너에서 대상 포트로 맺어진(ESTABLISHED) TCP 연결 수
const established = (port) => {
  const hex = port.toString(16).toUpperCase().padStart(4, '0');
  return ['/proc/net/tcp', '/proc/net/tcp6']
    .flatMap((file) => readFileSync(file, 'utf8').trim().split('\n').slice(1))
    .map((line) => line.trim().split(/\s+/))
    .filter(([, , remote, state]) => state === '01' && remote.endsWith(`:${hex}`)).length;
};

const measure = async ([label, target, options, size]) => {
  const clients = Array.from({ length: size }, () => createClient(target, options));
  await Promise.all(clients.map(connect));
  await sleep(300);
  const results = await callMany(clients, 300);
  const counts = [...countByServer(results).values()].sort((a, b) => b - a);
  const each = [0, 1, 2].map((i) => counts[i] ?? 0).join(' ');
  const failed = results.filter((r) => r.code).length;
  const clientSide = established(Number(target.split(':').at(-1)));
  const serverSide = new Set(results.filter((r) => r.peer).map((r) => `${r.servedBy} ${r.peer}`)).size;
  console.log([label, each, failed, clientSide, serverSide].join('\t'));
};

const index = process.argv[2];
if (index === undefined) {
  console.log('구성\t서버별 호출\t실패\t보낸 쪽 연결\t받은 쪽 연결');
  cases.forEach((_, i) => spawnSync('node', ['balance.mjs', String(i)], { stdio: 'inherit' }));
} else {
  await measure(cases[Number(index)]);
}
process.exit(0);
