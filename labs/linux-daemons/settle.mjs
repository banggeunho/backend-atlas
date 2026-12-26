// 정산 프로그램. 설정을 읽고 DB에 연결한다. 연결하지 못하면 1로 끝난다.
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { PORT, readMs } from './db.mjs';

const CONNECT_LIMIT_MS = 2_000;

export const connectOnce = (port, limitMs = CONNECT_LIMIT_MS) =>
  new Promise((resolve, reject) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.setTimeout(limitMs, () => socket.destroy(new Error('연결 제한 시간 초과')));
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.setTimeout(0);
      socket.off('error', reject);
      resolve(socket);
    });
  });

// 제한 시간 안에서 1초 간격으로 다시 연결한다. 0이면 한 번만 해 본다.
export const connectWithin = async (attempt, limitMs, { now = Date.now, wait = sleep } = {}) => {
  const end = now() + limitMs;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (now() + 1_000 > end) throw error;
    }
    await wait(1_000);
  }
};

const main = async () => {
  const retryMs = readMs(process.env.CONNECT_FOR_MS, 0);
  await sleep(readMs(process.env.SETUP_MS, 300)); // 설정을 읽는 시간
  const socket = await connectWithin(() => connectOnce(PORT), retryMs);
  console.log('DB에 연결됨');
  const lost = () => {
    console.error('DB 연결이 끊김');
    process.exit(1);
  };
  socket.once('error', lost);
  socket.once('close', lost);
  socket.resume();
};

const fail = (error) => {
  console.error(`DB에 연결하지 못함: ${error.code ?? error.message}`);
  process.exitCode = 1;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch(fail);
