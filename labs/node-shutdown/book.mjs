// 책의 9장 코드를 실습의 가짜 DB와 큐에 이은 서버. 표시한 줄 사이가 원고의 코드 그대로다.
// MODE=together면 SIGTERM을 받을 때 원고의 첫 코드(모두 한꺼번에 닫기)를 쓴다.
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeSync } from 'node:fs';
import { createPool } from './pool.mjs';

const { MODE = 'ordered', BACKEND } = process.env;
const LIMIT_MS = 8_000;
// 1분마다 도는 예약 작업을 실습과 같은 0.7초로 줄인다
const realInterval = globalThis.setInterval;
globalThis.setInterval = (job, ms) => realInterval(job, ms === 60_000 ? 700 : ms);
const call = async (path, value, signal) => {
  const response = await fetch(`http://127.0.0.1:${BACKEND}${path}`, { method: 'POST', body: JSON.stringify(value), signal });
  return response.json();
};
const pool = createPool({ max: 10, send: (text) => call('/db', { text }) });
const queue = {
  receive: ({ signal }) => call('/receive', {}, signal),
  ack: ({ id }) => call('/ack', { id }),
  giveBack: (job) => call('/back', job),
};
const saveTwice = async (name, waitMs) => {
  await pool.query(`${name}:1`);
  await sleep(waitMs);
  await pool.query(`${name}:2`);
};
const ship = ({ id }) => saveTwice(id, 1_000);
const makeFile = () => sleep(100);
let runs = 0;
const cancelUnpaid = () => saveTwice(`schedule-${(runs += 1)}`, 500);
const answer = async (request, response) => {
  await saveTwice(`order-${new URL(request.url, 'http://order').searchParams.get('id')}`, 300);
  response.end('ok');
};

// ---- 원고의 코드 시작 ----
const createTracker = () => {
  const running = new Map();
  const track = (name, job) => {
    const done =
      Promise.try(job).finally(
        () => running.delete(done));
    running.set(done, name);
    return done;
  };
  const idle = async () => {
    while (running.size > 0)
      await Promise.allSettled(
        running.keys());
  };
  const left = () =>
    [...running.values()];
  return { track, idle, left };
};

const tracker = createTracker();
const onRequest = (req, res) => {
  tracker.track('요청',
    () => answer(req, res))
    .catch((error) => {
      console.error('요청 실패', error);
      if (!res.headersSent)
        res.writeHead(500);
      res.end();
    });
};
const server = createServer(onRequest);
const timer = setInterval(() => {
  tracker.track('미결제 취소', cancelUnpaid)
    .catch((error) =>
      console.error('취소 실패', error));
}, 60_000);

const stopHttp = () =>
  new Promise((done, failed) => {
    // 응답을 마치고 쉬는 연결도 닫는다
    const sweep = setInterval(() =>
      server.closeIdleConnections(), 200);
    server.close((error) => {
      clearInterval(sweep);
      if (error) return failed(error);
      done();
    });
  });
const stopSchedule = () =>
  clearInterval(timer);

const startConsumer = (queue, handle) => {
  const stop = new AbortController();
  const { signal } = stop;
  // 취소된 것은 실패가 아니다
  const onStop = (error) => {
    if (!signal.aborted) throw error;
  };
  const work = async (job) => {
    const end = await handle(job, signal);
    if (end === 'returned') return;
    await queue.ack(job);
  };
  const take = async () => {
    const job = await queue
      .receive({ signal })
      .catch(onStop);
    if (!job) return;
    await tracker.track(
      `작업 ${job.id}`, () => work(job));
  };
  const pause = async (error) => {
    console.error('작업 실패', error);
    await sleep(1_000, null, { signal })
      .catch(onStop);
  };
  const run = async () => {
    while (!signal.aborted)
      await take().catch(pause);
  };
  const loops =
    Array.from({ length: 5 }, run);
  return () => {
    stop.abort();
    return Promise.all(loops);
  };
};

const allDone = async (jobs) => {
  const results =
    await Promise.allSettled(
      jobs.map(async (job) => job()));
  const failed = results.filter(
    (r) => r.status === 'rejected');
  failed.forEach(({ reason }) =>
    console.error('닫지 못함', reason));
  return failed.length === 0;
};
const closeInOrder = async () => {
  const blocked = await allDone([stopHttp,
    stopConsumer, stopSchedule]);
  await tracker.idle();
  // 새 일을 못 막았으면 풀을 두고 끝낸다
  if (!blocked) return 1;
  const closed = await allDone(
    [() => pool.end()]);
  return closed ? 0 : 1;
};
const giveUp = async () => {
  await sleep(LIMIT_MS);  // 18초
  console.error('제한 시간 초과, 남은 일:',
    tracker.left());
  return 1;
};

const quit = (code) => {
  // 앞의 로그까지 다 쓴 뒤에 끝낸다
  process.stderr.write(`종료 ${code}\n`,
    () => process.exit(code));
};
let closing = false;
process.on('SIGTERM', async () => {
  if (closing) return;
  closing = true;
  quit(await Promise.race(
    [closeInOrder(), giveUp()]));
});

const makeFiles = async (job, signal) => {
  const { sellers, next = 0 } = job;
  for (let i = next;
    i < sellers.length; i += 1) {
    if (signal.aborted) {
      await queue.giveBack(
        { ...job, next: i });
      return 'returned';
    }
    await makeFile(sellers[i]);
  }
};
const handle = (job, signal) =>
  job.sellers
    ? makeFiles(job, signal)
    : ship(job);
const stopConsumer =
  startConsumer(queue, handle);

// 기록만 더한다. 끝나는 동작은 그대로다
process.on('uncaughtExceptionMonitor',
  (error, origin) => {
    writeSync(2, JSON.stringify({
      origin,
      stack: error?.stack ??
        String(error),
      left: tracker.left(),
    }) + '\n');
  });
// ---- 원고의 코드 끝 ----

if (MODE === 'together') {
  process.removeAllListeners('SIGTERM');
  // ---- 원고의 첫 코드 시작 ----
process.on('SIGTERM', async () => {
  await Promise.all([
    stopHttp(),      // 요청
    stopConsumer(),  // 큐
    stopSchedule(),  // 예약 작업
    pool.end(),      // DB 풀
  ]);
  process.exit(0);
});
  // ---- 원고의 첫 코드 끝 ----
}
server.listen(0, () => process.send({ port: server.address().port }));
process.channel.unref();
