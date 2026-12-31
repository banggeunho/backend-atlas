import { createReadStream, readdirSync, readlinkSync, writeFileSync } from 'node:fs';
import { createServer, get } from 'node:http';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { createGzip } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { METHODS } from './methods.mjs';
import { createWatch, readOrders } from './orders.mjs';

// 받는 쪽이 도중에 떠나거나 읽는 쪽이 실패했을 때, 무엇이 남는지 방법마다 센다.
const FILE = '/tmp/orders.csv';
const PEOPLE = 100;
const ignore = () => {};

const openFiles = () =>
  readdirSync('/proc/self/fd').filter((fd) => {
    try {
      return readlinkSync(`/proc/self/fd/${fd}`) === FILE;
    } catch {
      return false;
    }
  }).length;

export const startServer = async (handler) => {
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, stop: () => (server.closeAllConnections(), server.close()) };
};

// 첫 조각을 받자마자 떠난다.
export const leaveEarly = async (url) => {
  const request = get(url, { agent: false });
  request.on('error', ignore);
  const [response] = await once(request, 'response');
  response.on('error', ignore);
  await once(response, 'readable');
  request.destroy();
};

const FILE_WAYS = {
  pipe: (response) => createReadStream(FILE).pipe(createGzip()).pipe(response),
  pipeline: (response) => pipeline(createReadStream(FILE), createGzip(), response).catch(ignore),
};
const countLeftFiles = async (way) => {
  const before = openFiles();
  const server = await startServer((request, response) => FILE_WAYS[way](response));
  await Promise.all(Array.from({ length: PEOPLE }, () => leaveEarly(server.url)));
  await pause(2_000);
  const left = openFiles() - before;
  server.stop();
  return left;
};

export const countLeftCursors = async (way, people = PEOPLE) => {
  const watch = createWatch();
  const server = await startServer((request, response) =>
    METHODS[way](readOrders(1_000_000, watch), response).catch(ignore));
  await Promise.all(Array.from({ length: people }, () => leaveEarly(server.url)));
  await pause(2_000);
  server.stop();
  return watch.openCursors;
};

const failing = () => Readable.from(readOrders(50_000, createWatch(), { failAt: 10_000 })).map((rows) => JSON.stringify(rows));
const FAIL_WAYS = {
  pipe: (response) => failing().on('error', ignore).pipe(response),
  pipeline: (response) => pipeline(failing(), response).catch(ignore),
};
export const seeFailure = async (way) => {
  const server = await startServer((request, response) => FAIL_WAYS[way](response));
  const request = get(server.url, { agent: false });
  request.on('error', ignore);
  const [response] = await once(request, 'response');
  response.resume();
  const outcome = await Promise.race([
    once(response, 'end').then(() => '정상으로 끝남', (error) => `오류 ${error.code}`),
    pause(5_000, '5초 뒤에도 기다림'),
  ]);
  request.destroy();
  server.stop();
  return `${response.statusCode}, ${outcome}`;
};

const main = async () => {
  writeFileSync(FILE, randomBytes(5 * 1024 * 1024));
  for (const way of ['pipe', 'pipeline']) {
    console.log(way, '남은 파일', await countLeftFiles(way), '읽기 실패', await seeFailure(way));
  }
  for (const way of ['drain', 'pipeline']) console.log(way, '남은 커서', await countLeftCursors(way));
  process.exit(0);
};
if (import.meta.main) await main();
