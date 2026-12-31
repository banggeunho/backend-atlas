// 새 일이 들어오는 세 곳: HTTP, 큐의 소비자, 예약 작업. 저마다 stop()이 새 일을 막는다.
import { setTimeout as sleep } from 'node:timers/promises';

export const createHttpStop = (server) => {
  const active = new Set();
  let last = false;
  const markLast = (response) => {
    if (!response.headersSent) response.setHeader('Connection', 'close');
  };
  server.prependListener('request', (request, response) => {
    if (last) markLast(response);
    active.add(response);
    response.once('close', () => active.delete(response));
  });
  return () =>
    new Promise((resolve, reject) => {
      last = true;
      active.forEach(markLast);
      const timer = setInterval(() => server.closeIdleConnections(), 200);
      server.close((error) => {
        clearInterval(timer);
        if (error) return reject(error);
        resolve();
      });
    });
};

// 작업을 큐에 돌려줬으면 handle이 RETURNED로 답한다. 그 작업에는 확인을 보내지 않는다.
export const RETURNED = 'returned';

export const startConsumer = ({ queue, handle, tracker, size, onError, retryMs = 1_000 }) => {
  const stopping = new AbortController();
  const { signal } = stopping;

  // 멈추느라 취소한 것은 실패가 아니다. 취소 오류는 라이브러리마다 달라 종류를 보지 않는다
  const ignoreStop = (error) => {
    if (!signal.aborted) throw error;
  };
  const work = async (job) => {
    const result = await handle(job, signal);
    if (result === RETURNED) return;
    await queue.ack(job);
  };
  const takeOne = async () => {
    const job = await queue.receive({ signal }).catch(ignoreStop);
    if (!job) return;
    await tracker.track(`작업 ${job.id}`, () => work(job));
  };
  const pause = async (error) => {
    onError(error);
    await sleep(retryMs, undefined, { signal }).catch(ignoreStop);
  };
  const run = async () => {
    while (!signal.aborted) await takeOne().catch(pause);
  };
  const loops = Array.from({ length: size }, run);
  return () => {
    stopping.abort();
    return Promise.all(loops);
  };
};

export const startSchedule = ({ everyMs, job, tracker, onError }) => {
  const timer = setInterval(() => tracker.track('예약 작업', job).catch(onError), everyMs);
  return () => clearInterval(timer);
};
