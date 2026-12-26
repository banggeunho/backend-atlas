import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const log = (id, result) =>
  appendFileSync('/logs/app.log', `${JSON.stringify({ id, result })}\n`);

const reply = (status, waitMs = 0) => async (req, res) => {
  await sleep(waitMs);
  log(req.headers['x-edge-id'], String(status));
  res.writeHead(status).end();
};

const cut = (req) => {
  log(req.headers['x-edge-id'], '연결 끊음');
  req.socket.resetAndDestroy();
};

const ROUTES = {
  '/products': reply(200),
  '/admin': reply(403),
  '/crash': cut,
  '/pay': reply(502),
  '/slow': reply(200, 1500),
  '/report': reply(200, 3000),
};

createServer((req, res) => {
  const path = new URL(req.url, 'http://app').pathname;
  return (ROUTES[path] ?? reply(404))(req, res);
}).listen(3000);
