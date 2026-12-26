import assert from 'node:assert/strict';
import { once } from 'node:events';
import { access, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { createServer, get } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { removeFile, sendAndClose, sendWithPipe } from './send.mjs';
import { oneOf, positiveInteger } from './settings.mjs';

// 리눅스와 macOS 모두에서 이 프로세스가 연 번호를 센다.
const openFiles = async () => (await readdir('/dev/fd')).length;
const exists = (path) => access(path).then(() => true, () => false);

const serve = async (t, size) => {
  const folder = await mkdtemp(join(tmpdir(), 'fd-lab-'));
  const path = join(folder, 'report.csv');
  await writeFile(path, Buffer.alloc(size));
  let settled;
  const sent = new Promise((resolve) => { settled = resolve; });
  const server = createServer((req, res) => sendAndClose(path, res).then(() => settled('ok'), (error) => settled(error.code)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await rm(folder, { recursive: true });
  });
  return { path, sent, url: `http://127.0.0.1:${server.address().port}` };
};

test('끝까지 보내면 파일을 지운다', async (t) => {
  const { path, sent, url } = await serve(t, 1_000);
  get(url, { agent: false }, (res) => res.resume());
  assert.equal(await sent, 'ok');
  assert.equal(await exists(path), false);
});

test('사용자가 중간에 끊어도 파일을 지우고 실패를 알린다', async (t) => {
  const { path, sent, url } = await serve(t, 32 * 1024 * 1024);
  get(url, { agent: false }, (res) => res.once('data', () => res.destroy()));
  assert.equal(await sent, 'ERR_STREAM_PREMATURE_CLOSE');
  assert.equal(await exists(path), false);
});

test('보내기 전에 이미 끊겼어도 파일을 닫고 지운다', async (t) => {
  const { path } = await serve(t, 1_000);
  const closed = new PassThrough();
  closed.destroy();
  await once(closed, 'close');
  const before = await openFiles();
  await assert.rejects(sendAndClose(path, closed), { code: 'ERR_STREAM_UNABLE_TO_PIPE' });
  await setTimeout(50);
  assert.equal(await openFiles(), before);
  assert.equal(await exists(path), false);
});

test('지우지 못하면 기록만 남기고, 원래 오류는 그대로 알린다', async (t) => {
  const { path } = await serve(t, 1_000);
  const folder = dirname(path); // 폴더는 rm이 지우지 못하고 읽을 수도 없다
  const log = t.mock.method(console, 'error', () => {});
  await removeFile(folder);
  await assert.rejects(sendAndClose(folder, new PassThrough()), { code: 'EISDIR' });
  const res = new PassThrough().on('error', () => {});
  sendWithPipe(folder, res);
  await setTimeout(50);
  assert.equal(log.mock.callCount(), 3);
});

test('1 이상의 정수만 받는다', () => {
  assert.equal(positiveInteger('횟수', '3'), 3);
  for (const value of [undefined, '', '0', '-1', '1.5', 'x']) assert.throws(() => positiveInteger('횟수', value));
});

test('정한 이름만 받는다', () => {
  assert.equal(oneOf('SEND', 'a', { a: 1 }), 1);
  for (const value of [undefined, 'b', 'toString']) assert.throws(() => oneOf('SEND', value, { a: 1 }));
});
