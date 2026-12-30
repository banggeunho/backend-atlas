// 표는 흉내 낸 이름 찾기로, 연결하는 코드는 진짜 http 요청으로 확인한다. 컨테이너가 필요 없다.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request as httpRequest } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { test } from 'node:test';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { T1 } from './model.mjs';

const book = openChapter('security/12-outbound-request');
const { isInside } = await book.evaluate('안쪽 주소의 목록', { BlockList, isIP }, ['isInside']);
// 원고는 https만 받는다. 시험에서는 같은 이름과 lookup으로 내 컴퓨터의 http 서버에 잇는다
const openWith = async (inside, port) => (await book.evaluate('확인한 주소로만 연결하기', { request: (url, options) => httpRequest(`http://${url.hostname}:${port}/`, options), isIP, isInside: inside }, ['open'])).open;

test('표: 적힌 주소와 닿은 곳', () => assert.deepEqual(book.experimentRows(0), T1(isInside)));

test('원고의 코드: 안쪽과 모르는 모양은 모두 안쪽이다', () => {
  const inside = ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.0.1', '169.254.169.254', '169.254.170.2', '100.64.0.1', '192.0.0.8', '198.19.0.1', '224.0.0.1', '255.255.255.255', '::1', '아무 글'];
  assert.deepEqual(inside.filter((ip) => !isInside(ip)), []);
  assert.deepEqual(['203.0.113.10', '172.32.0.1', '8.8.8.8'].filter(isInside), []);
});

const serve = async (work) => {
  let hits = 0;
  const server = createServer((req, res) => { hits += 1; res.end(req.headers.host); }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try { await work(server.address().port, () => hits); } finally { server.close(); }
};
const answer = async (req) => {
  const [res] = await once(req.end(), 'response');
  let body = '';
  for await (const piece of res) body += piece;
  return body;
};

test('원고의 코드: 안쪽을 가리키는 이름이면 연결하지 않고, 번호로 적은 주소는 받지 않는다', () => serve(async (port, hits) => {
  const open = await openWith(isInside, port);
  await assert.rejects(answer(open('https://pic.example/', async () => '127.0.0.1')), /안쪽 주소/);
  for (const host of ['127.0.0.1', '2130706433', '[::1]']) assert.throws(() => open(`https://${host}/`, null), /이름으로만/);
  for (const text of ['http://pic.example/', 'https://pic.example:6379/']) assert.throws(() => open(text, null), /https만/);
  assert.equal(hits(), 0);
}));

test('원고의 코드: 한 번만 찾고 그 주소로 연결하며, 이름은 그대로 남는다', () => serve(async (port, hits) => {
  // 시험 서버가 내 컴퓨터에 있으므로 127.0.0.1을 바깥으로 여긴다
  const open = await openWith((ip) => ip !== '127.0.0.1', port);
  let asked = 0;
  const body = await answer(open('https://pic.example/', async () => { asked += 1; return asked === 1 ? '127.0.0.1' : '10.0.0.1'; }));
  assert.deepEqual([body, asked, hits()], [`pic.example:${port}`, 1, 1]);
}));
