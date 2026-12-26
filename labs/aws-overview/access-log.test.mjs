import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { test } from 'node:test';
import { logAccess } from './access-log.mjs';

const HEADERS = { 'x-amz-cf-id': 'cf-1', 'x-amzn-trace-id': 'Root=1-a-b' };

const serve = async (t, handle) => {
  const { promise, resolve } = Promise.withResolvers();
  const server = createServer((req, res) => {
    logAccess(req, res, (line) => resolve(JSON.parse(line)));
    handle(req, res);
  }).listen(0);
  await once(server, 'listening');
  t.after(() => server.close());
  return { port: server.address().port, logged: promise };
};

test('응답을 마치면 두 ID와 sent true를 남긴다', async (t) => {
  const { port, logged } = await serve(t, (_, res) => res.writeHead(201).end());
  request({ port, path: '/orders?card=1', headers: HEADERS, agent: false }, (res) => res.resume()).end();
  const { ms, ...entry } = await logged;
  assert.deepEqual(entry, { cf_id: 'cf-1', trace_id: 'Root=1-a-b', path: '/orders', status: 201, sent: true });
  assert.ok(ms >= 0);
});

test('응답 전에 앞 구간이 끊으면 sent false를 남긴다', async (t) => {
  const { port, logged } = await serve(t, () => req.destroy());
  const req = request({ port, path: '/orders', headers: HEADERS, agent: false });
  req.on('error', () => {});
  req.end();
  assert.equal((await logged).sent, false);
});
