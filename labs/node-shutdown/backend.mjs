// 부하를 거는 쪽에서 실행하는 가짜 DB와 큐. 받은 일을 모두 적어 둔다.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const DB_MS = 20;

export const createQueue = ({ hiddenMs }) => {
  const waiting = [];
  const readers = [];
  const hidden = new Map();
  const log = [];

  const deliver = () => {
    while (waiting.length && readers.length) {
      const job = waiting.shift();
      const timer = setTimeout(() => put({ ...job }), hiddenMs);
      hidden.set(job.id, timer);
      log.push({ type: 'receive', id: job.id, at: performance.now() });
      readers.shift()(job);
    }
  };
  const put = (job) => {
    hidden.delete(job.id);
    waiting.push(job);
    deliver();
  };
  const finish = (id) => {
    clearTimeout(hidden.get(id));
    hidden.delete(id);
  };
  const receive = (signal) =>
    new Promise((resolve) => {
      const leave = () => {
        const i = readers.indexOf(resolve);
        if (i >= 0) readers.splice(i, 1);
        resolve(null);
      };
      signal.addEventListener('abort', leave, { once: true });
      setTimeout(leave, 2_000).unref();
      readers.push(resolve);
      deliver();
    });
  return {
    put, receive, log,
    ack: (id) => { finish(id); log.push({ type: 'ack', id, at: performance.now() }); },
    giveBack: (job) => { finish(job.id); log.push({ type: 'back', id: job.id, next: job.next, at: performance.now() }); put(job); },
    unfinished: () => hidden.size,
  };
};

const body = async (request) => {
  const chunks = await request.toArray();
  return chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
};

export const startBackend = async (queue) => {
  const writes = [];
  const gone = (response) => {
    const left = new AbortController();
    response.once('close', () => left.abort());
    return left.signal;
  };
  const routes = {
    '/db': async ({ text }) => {
      await sleep(DB_MS);
      writes.push({ text, at: performance.now() });
      return {};
    },
    '/receive': (_, response) => queue.receive(gone(response)),
    '/ack': ({ id }) => queue.ack(id) ?? {},
    '/back': (job) => queue.giveBack(job) ?? {},
  };
  const server = createServer(async (request, response) => {
    const answer = await routes[request.url](await body(request), response);
    response.end(JSON.stringify(answer));
  });
  await once(server.listen(0), 'listening');
  return { port: server.address().port, writes, close: () => { server.closeAllConnections(); server.close(); } };
};
