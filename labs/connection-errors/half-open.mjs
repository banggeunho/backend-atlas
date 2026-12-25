import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { capture } from './capture.mjs';
import { within } from './limit.mjs';
import { CUT_AFTER_MS, PORTS } from './ports.mjs';

const WATCH_MS = 20_000;
// 서버가 패킷을 버리기 시작한 뒤에 첫 확인 패킷이 나가도록 차단 시점보다 길게 둔다.
const IDLE_MS = 3000;

const open = async (setUp) => {
  const socket = connect({ host: 'server', port: PORTS.halfOpen, family: 4 });
  await within(5000, '연결', once(socket, 'connect'));
  setUp(socket);
  const started = performance.now();
  const result = { error: null, elapsed: 0, localPort: socket.localPort };
  socket.on('error', (error) => {
    result.error = error;
    result.elapsed = performance.now() - started;
  });
  return result;
};

const stateOf = ({ localPort }) => {
  const row = execFileSync('ss', ['-Htan', `sport = :${localPort}`], { encoding: 'utf8' }).trim();
  return row ? row.split(/\s+/)[0] : '없음';
};

const describe = ({ error, elapsed }) =>
  error ? `${error.code} (${error.syscall}) ${(elapsed / 1000).toFixed(1)}초` : '오류 없음';

// 보낸 ACK 가운데 첫 번째는 handshake의 마지막 ACK다.
const probesOf = (packets, { localPort }) => {
  const mine = packets.filter((p) => p.clientPort === localPort);
  return {
    sent: mine.filter((p) => p.sent && p.flags === 'ACK').length - 1,
    answered: mine.filter((p) => !p.sent && p.flags !== 'SYN+ACK').length,
  };
};

const dump = await capture(PORTS.halfOpen);
const plain = await open(() => {});
const probed = await open((socket) => socket.setKeepAlive(true, IDLE_MS));
await sleep(WATCH_MS);
const states = [plain, probed].map(stateOf);
const packets = await dump.stop();
const probes = [plain, probed].map((c) => probesOf(packets, c));

const row = (name, connection, i) =>
  [name, describe(connection), `${probes[i].sent}개`, `${probes[i].answered}개`, states[i]].join('\t');

console.log(`Node.js ${process.version}`);
console.log(`연결 ${CUT_AFTER_MS / 1000}초 뒤 패킷 차단, ${IDLE_MS / 1000}초 뒤 첫 확인, ${WATCH_MS / 1000}초 관찰`);
console.log('keepalive\t결과\t확인 패킷\t받은 답\tss의 상태');
console.log(row('끔', plain, 0));
console.log(row('켬', probed, 1));

const asExpected = plain.error === null && probed.error?.code === 'ETIMEDOUT' && probes[1].answered === 0;
process.exit(asExpected ? 0 : 1);
