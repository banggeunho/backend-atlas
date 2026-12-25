import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createSubmit } from './submit-order.mjs';

const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
const accepted = (req, res) => json(res, 202, { code: 'accepted', id: 1 });
const busy = (req, res) => json(res, 503, { code: 'busy' });
const cut = (req, res) => res.destroy();
const half = (req, res) => { res.writeHead(202, { 'content-length': 100 }); res.write('{"code":'); setTimeout(() => res.destroy(), 20); };
const html504 = (req, res) => res.writeHead(504).end('<html>');
const silent = () => {};

const run = async (...handlers) => {
  const keys = [];
  const waits = [];
  const server = http.createServer((req, res) => {
    keys.push(req.headers['idempotency-key']);
    handlers[keys.length - 1](req, res);
  });
  await new Promise((ok) => server.listen(0, ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const submit = createSubmit({
    fetch: (path, options) => fetch(base + path, options),
    sleep: async (ms) => waits.push(ms),
    random: () => 0.5,
  });
  const result = await submit({ sku: 'a' }, 'key-1');
  server.closeAllConnections();
  server.close();
  return { result, keys, waits };
};

test('접수되면 한 번만 보낸다', async () => {
  const { result, keys } = await run(accepted);
  assert.equal(result.code, 'accepted');
  assert.deepEqual(keys, ['key-1']);
});

for (const [name, first] of [['연결이 끊김', cut], ['본문을 받다 끊김', half], ['중간 장비의 504', html504], ['3초 동안 응답 없음', silent]]) {
  test(`${name}이면 같은 키로 한 번 다시 보낸다`, async () => {
    const { result, keys, waits } = await run(first, accepted);
    assert.equal(result.code, 'accepted');
    assert.deepEqual(keys, ['key-1', 'key-1']);
    assert.deepEqual(waits, [3500]);
  });
}

test('두 번 모두 거절이면 접수되지 않은 것이다', async () => {
  assert.equal((await run(busy, busy)).result.code, 'busy');
});

test('한 번이라도 결과를 모르면 busy로 단정하지 않는다', async () => {
  assert.equal((await run(cut, busy)).result.code, 'unknown');
});

test('품절은 다시 보내지 않는다', async () => {
  const soldOut = (req, res) => json(res, 409, { code: 'sold-out' });
  const { result, keys } = await run(soldOut);
  assert.equal(result.code, 'sold-out');
  assert.equal(keys.length, 1);
});

for (const status of [400, 401, 422]) {
  const denied = (req, res) => json(res, status, { code: 'denied' });
  test(`결과를 모른 뒤의 ${status}은 unknown으로 남긴다`, async () => {
    assert.equal((await run(cut, denied)).result.code, 'unknown');
  });
  test(`첫 응답이 ${status}이면 다시 보내지 않고 알린다`, async () => {
    const { result, keys } = await run(denied);
    assert.equal(result.code, 'rejected');
    assert.equal(keys.length, 1);
  });
}

test('결과를 모른 뒤에도 같은 키로 저장된 품절은 믿는다', async () => {
  const soldOut = (req, res) => json(res, 409, { code: 'sold-out' });
  assert.equal((await run(cut, soldOut)).result.code, 'sold-out');
});

test('처리 중이라는 답만 받으면 unknown이다', async () => {
  const processing = (req, res) => json(res, 202, { code: 'processing' });
  assert.equal((await run(processing, processing)).result.code, 'unknown');
  assert.equal((await run(processing, accepted)).result.code, 'accepted');
});

test('거절 뒤에 결과를 모르면 unknown이다', async () => {
  assert.equal((await run(busy, html504)).result.code, 'unknown');
});
