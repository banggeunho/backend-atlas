// 주문 서버. HTTP 주문, 큐의 발송 작업, 예약 작업이 DB 풀 하나를 함께 쓴다.
// MODE: now | http | together | ordered,  ERRORS: ignore면 잡히지 않은 예외를 기록만 하고 계속한다
import { writeSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { createPool } from './pool.mjs';
import { createShutdown } from './shutdown.mjs';
import { createHttpStop, RETURNED, startConsumer, startSchedule } from './sources.mjs';
import { createTracker } from './tracker.mjs';

const { MODE = 'ordered', ERRORS = 'exit', LONG = 'wait', LIMIT = '8000', BACKEND } = process.env;
const call = async (path, value, signal) => {
  const response = await fetch(`http://127.0.0.1:${BACKEND}${path}`, { method: 'POST', body: JSON.stringify(value), signal });
  return response.json();
};
const log = (text) => process.stderr.write(`${text}\n`);
const pool = createPool({ max: 10, send: (text) => call('/db', { text }) });
const tracker = createTracker();
const queue = {
  receive: ({ signal }) => call('/receive', {}, signal),
  ack: ({ id }) => call('/ack', { id }),
  giveBack: (job) => call('/back', job),
};

// 두 번 저장하고 그 사이에 외부 응답을 기다린다
const saveTwice = async (name, waitMs) => {
  await pool.query(`${name}:1`);
  await sleep(waitMs);
  await pool.query(`${name}:2`);
};

const runSteps = async (job, signal) => {
  for (let step = job.next ?? 0; step < job.steps; step += 1) {
    if (LONG === 'handover' && signal.aborted) {
      await queue.giveBack({ ...job, next: step });
      return RETURNED;
    }
    await sleep(job.stepMs);
    await pool.query(`${job.id}/${step}`);
  }
};
const handle = (job, signal) => (job.steps ? runSteps(job, signal) : saveTwice(job.id, 1_000));

// 연결을 빌린 채 콜백에서 예외가 나는 버그
const buggyOrder = async () => {
  await pool.connect();
  setTimeout(() => { throw new TypeError('쿠폰이 없음'); }, 5);
};
const routes = {
  '/health': async () => 'ok',
  '/buggy': buggyOrder,
  '/order': (id) => tracker.track(`주문 ${id}`, () => saveTwice(`order-${id}`, 300)),
};
const server = createServer(async (request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://order');
  try {
    await routes[pathname](searchParams.get('id'));
    response.end('ok');
  } catch (error) {
    response.writeHead(500).end(error.message);
  }
});
const stopHttp = createHttpStop(server);
const onError = (error) => log(`작업 실패: ${error.message}`);
const stopConsumer = startConsumer({ queue, handle, tracker, size: 5, onError });
let runs = 0;
const stopSchedule = startSchedule({ everyMs: 700, tracker, onError, job: () => saveTwice(`schedule-${(runs += 1)}-${process.pid}`, 500) });

const exit = (code) => process.stderr.write(`종료 ${code}\n`, () => process.exit(code));
const SHUTDOWNS = {
  now: () => exit(0),
  http: () => stopHttp().then(() => exit(0)),
  together: () => Promise.all([stopHttp(), stopConsumer(), stopSchedule(), tracker.idle(), pool.end()]).then(() => exit(0)),
  ordered: createShutdown({ sources: [stopHttp, stopConsumer, stopSchedule], tracker, shared: [pool.end], limitMs: Number(LIMIT), log, exit }),
};
process.on('SIGTERM', () => SHUTDOWNS[MODE]());
if (ERRORS === 'ignore') process.on('uncaughtException', (error) => log(`기록만 함: ${error.message}`));
process.on('uncaughtExceptionMonitor', (error, origin) => writeSync(2, `잡히지 않음(${origin}): ${error.message}\n`));
server.listen(0, () => process.send({ port: server.address().port }));
// 부모와 이은 통로가 프로세스를 붙잡지 않게 한다
process.channel.unref();
