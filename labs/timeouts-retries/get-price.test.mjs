import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { getPrice } from './get-price.mjs';

const PRICE = { price: 1000 };
const ok = (res) => res.end(JSON.stringify(PRICE));
const fail = (status, headers = {}) => (res) => res.writeHead(status, headers).end('error');
const cut = (res) => {
  res.writeHead(200, { 'content-length': 100 }).write('{"price":');
  setTimeout(() => res.destroy(), 20);
};
const slow = (res) => setTimeout(() => ok(res), 900);
const drip = (res) => {
  res.write('{');
  const timer = setInterval(() => res.write(' '), 30);
  res.on('close', () => clearInterval(timer));
};

let replies = [];
let hits = 0;
const server = http.createServer((req, res) => {
  hits += 1;
  (replies.length > 1 ? replies.shift() : replies[0])(res);
});
let url;
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => { hits = 0; });

const run = async (list, budgetMs = 1500, target = url) => {
  replies = list;
  const started = Date.now();
  const result = await getPrice(target, started + budgetMs).then((price) => ({ price }), (error) => ({ error }));
  return { ...result, ms: Date.now() - started };
};

test('바로 성공하면 한 번만 부른다', async () => {
  assert.deepEqual((await run([ok])).price, PRICE);
  assert.equal(hits, 1);
});

test('503 뒤 성공', async () => {
  assert.deepEqual((await run([fail(503), ok])).price, PRICE);
  assert.equal(hits, 2);
});

test('계속 503이면 두 번 시도하고 기다리지 않고 끝낸다', async () => {
  const { error, ms } = await run([fail(503)]);
  assert.equal(error.status, 503);
  assert.equal(hits, 2);
  assert.ok(ms < 250, `${ms}ms`);
});

test('Retry-After가 남은 시간보다 길면 재시도하지 않는다', async () => {
  const { error, ms } = await run([fail(503, { 'retry-after': '5' }), ok]);
  assert.equal(error.status, 503);
  assert.equal(hits, 1);
  assert.ok(ms < 200, `${ms}ms`);
});

test('Retry-After만큼 기다린 뒤 재시도한다', async () => {
  const { price, ms } = await run([fail(503, { 'retry-after': '1' }), ok], 2000);
  assert.deepEqual(price, PRICE);
  assert.ok(ms >= 1000, `${ms}ms`);
});

test('HTTP 날짜로 온 Retry-After도 지킨다', async () => {
  const date = new Date(Date.now() + 60_000).toUTCString();
  assert.equal((await run([fail(503, { 'retry-after': date }), ok])).error.status, 503);
  assert.equal(hits, 1);
});

test('본문 수신 중 끊기면 다시 시도한다', async () => {
  assert.deepEqual((await run([cut, ok])).price, PRICE);
  assert.equal(hits, 2);
});

test('본문이 조금씩 와도 시도별 타임아웃에 끊는다', async () => {
  assert.deepEqual((await run([drip, ok])).price, PRICE);
  assert.equal(hits, 2);
});

test('400은 다시 시도하지 않는다', async () => {
  assert.equal((await run([fail(400)])).error.status, 400);
  assert.equal(hits, 1);
});

test('잘못된 URL은 다시 시도하지 않는다', async () => {
  const { error, ms } = await run([ok], 1500, 'not-a-url');
  assert.equal(error.cause.code, 'ERR_INVALID_URL');
  assert.equal(hits, 0);
  assert.ok(ms < 50, `${ms}ms`);
});

test('남은 시간이 부족하면 부르지 않는다', async () => {
  assert.equal((await run([ok], 10)).error.message, 'deadline exceeded');
  assert.equal(hits, 0);
});

test('느린 서버라도 데드라인 안에 끝난다', async () => {
  const { error, ms } = await run([slow], 400);
  assert.equal(error.name, 'TimeoutError');
  assert.equal(hits, 1);
  assert.ok(ms < 500, `${ms}ms`);
});
