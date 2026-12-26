import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { onlyResult, parseEvents, parseRequests, summarize } from './evidence.mjs';
import { passOn } from './pass-on.mjs';
import { send } from './request.mjs';

const EVENTS = ['1000000000 kill 15 -', '3000000000 kill 9 -', '3100000000 die - 137'];

test('SIGTERM부터 끝날 때까지의 시각과 종료 코드를 읽는다', () => {
  assert.deepEqual(parseEvents(EVENTS), { termAt: 1_000, killAt: 3_000, diedAt: 3_100, code: 137 });
  assert.equal(parseEvents([EVENTS[0], '1200000000 die - 0']).killAt, null);
});

test('기록이 빠졌으면 0으로 채우지 않고 실패한다', () => {
  assert.throws(() => parseEvents([EVENTS[2]]), /SIGTERM이나 종료 기록이 없음/);
  assert.throws(() => summarize(parseEvents(EVENTS), []), /예상하지 못한/);
  assert.throws(() => summarize(parseEvents(EVENTS), parseRequests(['request 1 2 timeout'])), /timeout/);
});

test('SIGTERM 뒤에 보낸 요청과 끊긴 요청을 센다', () => {
  const requests = parseRequests(['ready', 'request 900 1100 ok', 'request 1500 3100 cut', 'request 1600 1900 ok', 'request 3200 3201 refused']);
  assert.deepEqual(summarize(parseEvents(EVENTS), requests), { seconds: 2.1, code: 137, forced: true, after: 2, ok: 2, cut: 1 });
});

test('요청이 하나뿐이면 끝나거나 끊긴 기록만 받는다', () => {
  assert.equal(onlyResult([{ result: 'ok' }]), '끝남');
  assert.equal(onlyResult([{ result: 'cut' }]), '끊김');
  assert.throws(() => onlyResult([{ result: 'refused' }]), /refused/);
  assert.throws(() => onlyResult([{ result: 'ok' }, { result: 'ok' }]));
});

test('연결된 뒤 끊긴 것과 연결되지 못한 것을 구분한다', async () => {
  const server = createServer((socket) => socket.once('data', () => socket.destroy()));
  await once(server.listen(0), 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await send(url, 1_000)).result, 'cut');
  server.close();
  await once(server, 'close');
  assert.equal((await send(url, 1_000)).result, 'refused');
});

const start = async (file, args = [], env = {}) => {
  const child = spawn(process.execPath, [file, ...args], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  const lines = [];
  child.stdout.on('data', (chunk) => lines.push(...String(chunk).split('\n').filter(Boolean)));
  const ended = once(child, 'close');
  const failed = ended.then(([code]) => { throw new Error(`준비되기 전에 ${code}로 끝남`); });
  await Promise.race([once(child.stdout, 'data'), failed]);
  return { child, ended, lines };
};

const startServer = (env) => start('server.mjs', [], env);

const order = () => send('http://127.0.0.1:3000/order', 5_000);

test('시작하지 못한 서버를 기다리지 않는다', async () => {
  await assert.rejects(startServer({ WORK_MS: '0' }), /준비되기 전에 1로 끝남/);
});

test('처리 중인 요청을 끝내고 0으로 끝난다. SIGTERM이 또 와도 종료 절차는 한 번만 시작한다', async () => {
  const { child, ended, lines } = await startServer({ WORK_MS: '600' });
  const pending = order();
  await sleep(200);
  child.kill('SIGTERM');
  await sleep(100);
  child.kill('SIGTERM');
  assert.equal((await order()).result, 'refused');
  assert.equal((await pending).result, 'ok');
  assert.deepEqual(await ended, [0, null]);
  assert.deepEqual(lines, ['ready', 'SIGTERM 받음']);
});

const keepOrdering = async (agent) => {
  const results = [];
  while (results.at(-1) !== 'refused' && results.at(-1) !== 'cut') {
    results.push((await send('http://127.0.0.1:3000/order', 5_000, agent)).result);
    await sleep(5);
  }
  return results;
};

test('같은 연결로 요청이 이어져도 하던 것만 마치고 끝난다', async () => {
  const { child, ended } = await startServer({ WORK_MS: '300', LIMIT_MS: '3000' });
  const agent = new http.Agent({ keepAlive: true });
  const pending = keepOrdering(agent);
  await sleep(450);
  child.kill('SIGTERM');
  assert.deepEqual(await pending, ['ok', 'ok', 'refused']);
  assert.deepEqual(await ended, [0, null]);
});

test('요청을 마친 뒤 자식의 정리까지 기다리고 끝난다', async () => {
  const { child, lines } = await start('parent.mjs', ['pass']);
  child.kill('SIGTERM');
  assert.deepEqual(await once(child, 'exit'), [0, null]);
  await sleep(100);
  assert.deepEqual(lines, ['ready', 'SIGTERM 받음', '자식: SIGTERM 받음', '자식: 정리 끝']);
});

test('이미 끝난 자식은 기다리지 않는다', async () => {
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  await passOn(child);
});

test('서버가 멈추기 전에 부하가 끝나면 실패한다', async () => {
  const { child, ended } = await startServer({ WORK_MS: '100' });
  const load = spawn(process.execPath, ['load.mjs', 'http://127.0.0.1:3000', 'new', '500'], { stdio: 'ignore' });
  assert.deepEqual(await once(load, 'exit'), [1, null]);
  child.kill('SIGTERM');
  await ended;
});

test('제한 시간이 지나면 스스로 1로 끝난다', async () => {
  const { child, ended } = await startServer({ WORK_MS: '3000', LIMIT_MS: '300' });
  const pending = order();
  await sleep(200);
  child.kill('SIGTERM');
  assert.deepEqual(await ended, [1, null]);
  assert.equal((await pending).result, 'cut');
});

test('핸들러가 없으면 SIGTERM의 기본 동작으로 바로 끝난다', async () => {
  const { child, ended } = await startServer({ ON_TERM: 'none', WORK_MS: '3000' });
  const pending = order();
  await sleep(200);
  child.kill('SIGTERM');
  assert.deepEqual(await ended, [null, 'SIGTERM']);
  assert.equal((await pending).result, 'cut');
});

test('잘못된 설정은 시작할 때 거절한다', async () => {
  for (const env of [{ WORK_MS: '0' }, { LIMIT_MS: 'abc' }, { LIMIT_MS: '2147483648' }, { ON_TERM: 'toString' }]) {
    const child = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, ...env }, stdio: 'ignore' });
    assert.deepEqual(await once(child, 'exit'), [1, null]);
  }
});
