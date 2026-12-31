import { createServer } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { createGate } from './gate.mjs';

// 재고 서버를 흉내 낸다. 한꺼번에 100개까지 처리하고, 하나에 50ms, 100개 가운데 하나는 300ms가 걸린다.
const CAPACITY = 100;
const NORMAL_MS = 50;
const SLOW_MS = 300;
const DETAIL = 'x'.repeat(20_000);
const EMPTY = { received: 0, finished: 0, closedEarly: 0, open: 0, maxOpen: 0 };

let stats = { ...EMPTY };
let gate = createGate(CAPACITY);

const readOptions = (url) => ({
  id: Number(url.pathname.split('/')[2]),
  ms: Number(url.searchParams.get('ms')) || undefined,
  failId: Number(url.searchParams.get('fail') ?? NaN),
  even: url.searchParams.has('even'),
});
const serviceTime = ({ id, ms, even }) => ms ?? (!even && id % 100 === 37 ? SLOW_MS : NORMAL_MS);

const answerStock = async (request, response, options) => {
  const current = stats;
  current.received += 1;
  current.open += 1;
  current.maxOpen = Math.max(current.maxOpen, current.open);
  response.on('close', () => {
    current.open -= 1;
    current[response.writableFinished ? 'finished' : 'closedEarly'] += 1;
  });
  const turn = gate;
  await turn.enter();
  await pause(serviceTime(options));
  turn.leave();
  if (response.destroyed) return;
  response.statusCode = options.id === options.failId ? 500 : 200;
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify({ id: options.id, stock: options.id % 50, detail: DETAIL }));
};

const reset = (response) => {
  stats = { ...EMPTY };
  gate = createGate(CAPACITY);
  response.end('ok');
};

const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://stock');
  if (url.pathname === '/stats') return response.end(JSON.stringify(stats));
  if (url.pathname === '/reset') return reset(response);
  return answerStock(request, response, readOptions(url));
});
server.listen({ port: 8080, backlog: 4_096 });
