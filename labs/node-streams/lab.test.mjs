import assert from 'node:assert/strict';
import { get } from 'node:http';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { countLeftCursors, leaveEarly, seeFailure, startServer } from './cleanup.mjs';
import { toCsv } from './csv.mjs';
import { answerCsv, METHODS, sendCsv } from './methods.mjs';
import { createWatch, readOrders } from './orders.mjs';
import { receive } from './receiver.mjs';

const NO_WAIT = { waitMs: 0 };
const collect = () => {
  const parts = [];
  const sink = new Writable({ write: (chunk, _, done) => (parts.push(chunk), done()) });
  return { sink, text: () => Buffer.concat(parts).toString() };
};

test('쉼표, 따옴표, 줄바꿈이 있는 칸은 따옴표로 감싼다', () => {
  assert.equal(toCsv([{ a: 1, b: 'x,y', c: '큰 "것"', d: '두\n줄' }]), '1,"x,y","큰 ""것""","두\n줄"\r\n');
});

test('어느 방법이든 같은 내용을 보낸다', async () => {
  const texts = [];
  for (const send of Object.values(METHODS)) {
    const { sink, text } = collect();
    await send(readOrders(2_500, undefined, NO_WAIT), sink);
    if (!sink.writableFinished) await once(sink, 'finish');
    texts.push(text());
  }
  assert.equal(new Set(texts).size, 1);
  assert.equal(texts[0].split('\r\n').length, 2_501);
});

test('pipeline은 받는 쪽이 멈추면 읽기도 멈춘다', async () => {
  const watch = createWatch();
  const stuck = new Writable({ write() {} });
  const stop = new AbortController();
  const running = METHODS.pipeline(readOrders(1_000_000, watch, NO_WAIT), stuck, { signal: stop.signal });
  await pause(200);
  assert.ok(watch.rowsRead <= 3_000, `읽은 건수 ${watch.rowsRead}`);
  stop.abort();
  await assert.rejects(running, { name: 'AbortError' });
  await pause(20);
  assert.equal(watch.openCursors, 0);
});

test('write()의 결과를 보지 않으면 받는 쪽이 멈춰도 계속 읽는다', async () => {
  const watch = createWatch();
  const stuck = new Writable({ write() {} });
  await METHODS.ignore(readOrders(50_000, watch, NO_WAIT), stuck);
  assert.equal(watch.rowsRead, 50_000);
  assert.ok(stuck.writableLength > 1_000_000);
});

test('받는 쪽이 떠나면 pipeline은 커서를 닫고, drain만 기다리는 코드는 남긴다', async () => {
  assert.equal(await countLeftCursors('pipeline', 5), 0);
  assert.equal(await countLeftCursors('drain', 5), 5);
});

test('읽는 쪽이 실패하면 pipeline은 연결을 끊고, pipe는 끝내지 않는다', async () => {
  assert.match(await seeFailure('pipeline'), /200, 오류 ECONNRESET/);
  assert.match(await seeFailure('pipe'), /200, 5초 뒤에도 기다림/);
});

const quiet = () => {};
const answer = (open, options) => (request, response) => answerCsv(open, response, { ...options, log: quiet });
const status = async ({ limitMs, ...options }) => {
  const watch = createWatch();
  const server = await startServer(answer((signal) => readOrders(5_000, watch, { waitMs: 0, ...options, signal }), limitMs ? { limitMs } : {}));
  const request = get(server.url, { agent: false });
  request.on('error', () => {});
  const [response] = await once(request, 'response');
  response.resume();
  const end = await once(response, 'end').then(() => 'end', (error) => error.code);
  await pause(50);
  server.stop();
  return { code: response.statusCode, end, open: watch.openCursors };
};

test('첫 묶음부터 실패하면 500, 도중에 실패하면 200 뒤에 끊긴다', async () => {
  assert.deepEqual(await status({ failAt: 0 }), { code: 500, end: 'end', open: 0 });
  assert.deepEqual(await status({ failAt: 2_000 }), { code: 200, end: 'ECONNRESET', open: 0 });
  assert.deepEqual(await status({}), { code: 200, end: 'end', open: 0 });
});

test('제한 시간은 첫 조회부터 센다', async () => {
  assert.deepEqual(await status({ waitMs: 200, limitMs: 50 }), { code: 500, end: 'end', open: 0 });
});

class FakeResponse extends Writable {
  writeHead() {}
}
test('첫 쓰기에서 실패해도, 이미 끊긴 응답이어도 커서를 닫는다', async () => {
  const watch = createWatch();
  const open = (signal) => readOrders(5_000, watch, { waitMs: 0, signal });
  const failing = new FakeResponse({ write: (chunk, _, done) => done(new Error('쓰기 실패')) });
  await assert.rejects(sendCsv(open, failing), /쓰기 실패/);
  assert.equal(watch.openCursors, 0);
  const gone = new FakeResponse({ write: (chunk, _, done) => done() });
  gone.destroy();
  await assert.rejects(sendCsv(open, gone));
  assert.equal(watch.openCursors, 0);
});

test('첫 조회 중에 여러 명이 떠나면 보낸 조회만 마치고 커서를 모두 닫는다', async () => {
  const watch = createWatch();
  const server = await startServer(answer((signal) => readOrders(5_000, watch, { waitMs: 300, signal })));
  const requests = Array.from({ length: 20 }, () => get(server.url, { agent: false }).on('error', quiet));
  await pause(150);
  assert.equal(watch.openCursors, 20);
  requests.forEach((request) => request.destroy());
  await pause(500);
  server.stop();
  assert.deepEqual(watch, { rowsRead: 20_000, openCursors: 0 });
});

test('끝까지 받으면 오류가 남지 않는다', async () => {
  const errors = [];
  const server = await startServer((request, response) =>
    answerCsv((signal) => readOrders(20_000, undefined, { waitMs: 0, signal }), response, { log: (error) => errors.push(error) }));
  const results = await Promise.all(Array.from({ length: 10 }, () => receive(server.url)));
  await pause(50);
  server.stop();
  assert.ok(results.every(({ end }) => end === 'complete'));
  assert.deepEqual(errors, []);
});

test('첫 조각을 받고 떠나도 커서를 닫고, 오류는 잡아서 남긴다', async () => {
  const watch = createWatch();
  const errors = [];
  const server = await startServer((request, response) =>
    answerCsv((signal) => readOrders(1_000_000, watch, { signal }), response, { log: (error) => errors.push(error) }));
  await Promise.all(Array.from({ length: 5 }, () => leaveEarly(server.url)));
  await pause(300);
  server.stop();
  assert.equal(watch.openCursors, 0);
  assert.equal(errors.length, 5);
});

test('느린 수신자는 정한 속도로 읽고, 시간이 지나면 떠난다', async () => {
  const server = await startServer((request, response) => response.end(Buffer.alloc(3_000_000)));
  const slow = await receive(server.url, { bytesPerSecond: 1_000_000, maxMs: 1_000 });
  assert.equal(slow.end, 'left');
  assert.ok(slow.bytes > 700_000 && slow.bytes < 1_200_000, `받은 양 ${slow.bytes}`);
  const fast = await receive(server.url);
  assert.deepEqual([fast.end, fast.bytes], ['complete', 3_000_000]);
  server.stop();
});
