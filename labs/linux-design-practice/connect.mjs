import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { openFiles, overflows, waitingConnections } from './kernel.mjs';
import { probe } from './probe.mjs';
import { readRounds } from './rounds.mjs';

const PORT = 3000;
const BACKLOG = 511;
const BLOCK_MS = 5_000;
const READY_MS = 5_000;
const SERVER = fileURLToPath(new URL('server.mjs', import.meta.url));

export const CASES = {
  정상: {},
  '듣는 프로세스 없음': { absent: true },
  '루프 막힘, 연결 100개': { block: true, held: 100 },
  '루프 막힘, 연결 600개': { block: true, held: 600 },
  '루프 막힘, 연결 600개, 대기열 1024': { block: true, held: 600, backlog: 1_024 },
  '연결 600개만': { held: 600 },
  'fd 한도 64, 연결 100개': { files: 64, held: 100 },
};

const next = async (child, message) => {
  const [received] = await once(child, 'message', { signal: AbortSignal.timeout(READY_MS) });
  if (received !== message) throw new Error(`${message}를 기다렸는데 ${received}가 왔습니다`);
};

const failOnExit = async (child) => {
  const [code] = await once(child, 'exit');
  throw new Error(`서버가 준비되기 전에 끝남: 종료 코드 ${code}`);
};

export const startServer = async ({ files = 4_096, backlog = BACKLOG }) => {
  const child = spawn('sh', ['-c', `ulimit -n ${files} && exec node "$0" "$@"`, SERVER, PORT, backlog], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  await Promise.race([next(child, 'ready'), failOnExit(child)]);
  return child;
};

export const stopServer = async (child) => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGKILL');
  await once(child, 'exit');
};

const hold = (count) => {
  const held = { established: 0 };
  const connect = () =>
    net.connect(PORT, '127.0.0.1')
      .on('connect', () => { held.established += 1; })
      .on('error', () => {});
  held.sockets = Array.from({ length: count }, connect);
  return held;
};

// 막힌 서버에서는 커널이 대기열의 상한보다 하나 더 맺는다. 다르면 재려던 조건이 아니다.
// 막지 않은 서버는 꺼내 가는 속도에 따라 수가 달라지므로 보지 않는다.
export const checkEstablished = (established, { block, held = 0, backlog = BACKLOG }) => {
  const expected = Math.min(held, backlog + 1);
  if (!block || established === expected) return;
  throw new Error(`맺어진 연결이 ${expected}개여야 하는데 ${established}개입니다`);
};

const blockLoop = async (child) => {
  child.send({ block: BLOCK_MS });
  await next(child, 'blocking');
};

const measure = async (child, held, settings) => {
  await sleep(500);
  const { established } = held;
  checkEstablished(established, settings);
  const before = overflows();
  const result = await probe(PORT);
  const evidence = { established, queue: waitingConnections(PORT), dropped: overflows() - before, files: child ? openFiles(child.pid) : null };
  return { ...result, ...evidence };
};

const observe = async (child, settings) => {
  if (settings.block) await blockLoop(child);
  const held = hold(settings.held ?? 0);
  try {
    return await measure(child, held, settings);
  } finally {
    held.sockets.forEach((socket) => socket.destroy());
  }
};

export const runCase = async (settings) => {
  if (settings.absent) return observe(null, settings);
  const child = await startServer(settings);
  try {
    return await observe(child, settings);
  } finally {
    await stopServer(child);
  }
};

const main = async (rounds) => {
  console.log(['조건', '먼저 맺어진 수', '연결', '맺은 시간(ms)', '답', '쌓인 연결', '넘침', 'fd'].join('\t'));
  for (let round = 0; round < rounds; round += 1) {
    for (const [name, settings] of Object.entries(CASES)) {
      const r = await runCase(settings);
      console.log([name, r.established, r.connect, r.connectMs?.toFixed(1) ?? '-', r.answer, r.queue ?? '없음', r.dropped, r.files ?? '-'].join('\t'));
    }
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(readRounds(process.argv[2]));
