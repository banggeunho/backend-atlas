// 응답이 없거나 중간에 끊길 때 클라이언트가 실패로 처리하고 계속 동작하는지 본다.
import http2 from 'node:http2';
import { once } from 'node:events';
import { makeClient } from './session.mjs';

process.on('uncaughtException', (error) => {
  console.log(`프로세스가 죽을 오류\t${error.code}`);
  process.exit(1);
});

const later = (work) => setTimeout(work, 30);
const FAULTS = {
  '/ok': (stream) => stream.end('56789'),
  '/session-cut': (stream) => later(() => stream.session.destroy()),
  '/reset-cancel': (stream) => later(() => stream.close(http2.constants.NGHTTP2_CANCEL)),
  '/reset-no-error': (stream) => later(() => stream.close(http2.constants.NGHTTP2_NO_ERROR)),
  '/short': (stream) => later(() => stream.end()),
};

const server = http2.createServer();
server.on('stream', (stream, headers) => {
  stream.on('error', () => {});
  const [path, query] = headers[':path'].split('?');
  if (path === '/never') return;
  stream.respond({ ':status': 200, ...(query === 'length' ? { 'content-length': 10 } : {}) });
  stream.write('01234');
  FAULTS[path](stream);
});
server.listen(0);
await once(server, 'listening');

const client = makeClient(`http://127.0.0.1:${server.address().port}`, 400);
const show = async (path) => {
  const result = await client.get(path).then(
    (r) => `성공 ${r.body.length}/10바이트`,
    (e) => `실패 ${e.code ?? e.message}`,
  );
  console.log(`${path}\t${result}`);
};

for (const path of Object.keys(FAULTS)) {
  await show(`${path}?length`);
  await show(path);
}
await show('/never');
await show('/ok?length');
process.exit(0);
