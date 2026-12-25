import { lookup } from 'node:dns/promises';
import { once } from 'node:events';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { capture, format } from './capture.mjs';
import { within } from './limit.mjs';
import { PORTS } from './ports.mjs';
import { synSettings } from './sysctl.mjs';

const LIMIT_MS = 15_000;
const { address: host } = await lookup('server', { family: 4 });

const sendRequest = async (socket) => {
  await once(socket, 'connect');
  socket.write('GET /pay');
};

// FIN을 받고도 두 번 쓴다. 두 번째 쓰기는 첫 쓰기에 대한 RST가 온 뒤에 한다.
const writeTwiceAfterFin = async (socket, dump) => {
  socket.resume();
  await once(socket, 'end');
  socket.write('GET /pay');
  await dump.received('RST');
  socket.write('GET /pay');
};

const CASES = [
  { name: '대기 중인 프로세스 없음', port: PORTS.refused, expected: 'ECONNREFUSED', act: async () => {} },
  { name: '방화벽이 SYN을 버림', port: PORTS.dropped, expected: 'ETIMEDOUT', act: async () => {} },
  { name: '서버가 요청을 읽고 RST로 끊음', port: PORTS.reset, expected: 'ECONNRESET', act: sendRequest },
  { name: '상대가 닫은 연결에 두 번 씀', port: PORTS.closed, expected: 'EPIPE', act: writeTwiceAfterFin },
];

const errorOf = (socket) => new Promise((resolve) => { socket.once('error', resolve); });

const run = async ({ name, port, act }) => {
  const dump = await capture(port);
  const started = performance.now();
  // allowHalfOpen이 꺼져 있으면 Node.js가 상대의 FIN을 보고 연결을 스스로 닫는다.
  const socket = connect({ host, port, allowHalfOpen: true });
  const failed = errorOf(socket);
  act(socket, dump).catch(() => {});
  const error = await within(LIMIT_MS, name, failed);
  const elapsed = performance.now() - started;
  await sleep(200);
  return { error, elapsed, packets: await dump.stop() };
};

const report = ({ name, expected }, { error, elapsed, packets }) => {
  console.log(`\n[${name}]\n${error.code} (${error.syscall}) ${(elapsed / 1000).toFixed(1)}초`);
  console.log(packets.map(format).join(' '));
  if (error.code !== expected) throw new Error(`${name}: ${expected}를 기대했으나 ${error.code}`);
};

console.log(`Node.js ${process.version}, ${synSettings()}`);
for (const item of CASES) report(item, await run(item));
process.exit(0);
