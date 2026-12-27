// 책의 9장 코드를 순서대로 합친 서버. 표시한 줄 사이가 원고의 코드 그대로다.
// 큐, 풀, 택배사는 메모리에서 흉내 내고, 한 일을 부모에게 한 줄씩 알린다. CASE로 상황을 고른다.
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeSync } from 'node:fs';

// 1분마다 도는 예약 작업을 0.2초로 줄여 시험한다
const realInterval = globalThis.setInterval;
globalThis.setInterval = (job, ms) => realInterval(job, ms === 60_000 ? 200 : ms);

const { CASE = 'ok' } = process.env;
const LIMIT_MS = CASE === 'late' ? 400 : 3_000;
const say = (text) => process.send(text);
let ended = false;
const pool = { end: async () => { ended = true; say('풀 닫음'); } };
const save = async (text) => {
  if (ended) throw new Error('Cannot use a pool after calling end on the pool');
  say(`저장 ${text}`);
};
const saveTwice = async (name, ms) => {
  await save(`${name}:1`);
  await sleep(ms);
  await save(`${name}:2`);
};
const jobs = [{ id: 1 }, { id: 2 }, { id: 3, sellers: ['가', '나', '다', '라', '마', '바', '사', '아'] }];
const queue = {
  receive: async ({ signal }) => jobs.shift() ?? new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
  ack: async ({ id }) => say(`확인 ${id}`),
  giveBack: async ({ id, next }) => say(`돌려줌 ${id} 다음 ${next}`),
};
const ship = async ({ id }) => {
  if (CASE === 'jobfail' && id === 2) throw new Error('재고 없음');
  await saveTwice(`작업${id}`, CASE === 'late' ? 2_000 : 500);
};
const makeFile = async (seller) => { await sleep(120); say(`파일 ${seller}`); };
const cancelUnpaid = () => saveTwice('취소', 100);
const answer = async (request, response) => {
  if (request.url === '/broken') throw new Error('주문 오류');
  await saveTwice('주문', 500);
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

if (CASE === 'stopfail') server.close();
if (CASE === 'throw') setTimeout(() => { throw new TypeError('쿠폰이 없음'); }, 150);
if (CASE === 'reject') setTimeout(() => { Promise.reject('문자열 거부'); }, 150);
if (CASE !== 'stopfail') server.listen(0, () => process.send({ port: server.address().port }));
if (CASE === 'stopfail') process.send({ port: 0 });
process.channel.unref();
