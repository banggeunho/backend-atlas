// 두 표를 다시 얻고, 바깥의 기록이 상태와 끊긴 요청까지 적는지 본다.
import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { test } from 'node:test';
import { compile, filesOf } from '../code-common/ts.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { open, T1, T2, walk } from './scenes.mjs';

const book = openChapter('code-structure/05-pipeline');
test('표: 지나간 곳과 남은 기록', async () => {
  assert.deepEqual(book.experimentRows(0), (await T1()).map((row) => row.map(String)));
  assert.deepEqual(book.experimentRows(1), await T2());
});

test('원고의 코드: 답한 상태를 한 줄씩 적는다', async () => {
  const lines = (await walk()).map(({ outside }) => outside);
  assert.ok(lines.every((one) => one.length === 1 && one[0].done));
  assert.deepEqual(lines.map(([one]) => one.status), [200, 401, 400, 500, 404]);
});

test('원고의 말: 깨진 본문은 바깥에만 남는다', async () => {
  const app = await open();
  const res = await fetch(`${app.url}/orders/1`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  await res.text(); await new Promise((done) => { setTimeout(done, 20); });
  assert.deepEqual([res.status, app.inside.length, app.outside.map(({ status }) => status)], [400, 0, [400]]);
  await app.close();
});

test('원고의 코드: 답하기 전에 끊긴 요청도 적는다', async () => {
  const built = compile(filesOf(book.codeOf('가장 바깥에 둔 기록')));
  const { access } = await built.load('access.js');
  let written;
  const line = new Promise((done) => { written = done; });
  const server = createServer((req, res) => access(written)(req, res, () => {})).listen(0, '127.0.0.1');
  await new Promise((done) => { server.once('listening', done); });
  const req = get({ port: server.address().port, path: '/slow' });
  req.on('error', () => {});
  setTimeout(() => req.destroy(), 50);
  const { url, done } = await line;
  assert.deepEqual([url, done], ['/slow', false]);
  server.close(); built.clean();
});
