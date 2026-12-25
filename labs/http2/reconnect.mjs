// 서버를 새것으로 바꿀 때 클라이언트가 GOAWAY를 받고 새 연결로 넘어가는지 본다.
import http2 from 'node:http2';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeClosable } from './graceful.mjs';
import { makeClient } from './session.mjs';

const open = async (name, port) => {
  const server = http2.createServer(async (req, res) => {
    await sleep(Number(req.url.slice(1)));
    if (!res.stream.destroyed) res.end(name);
  });
  const close = makeClosable(server);
  server.listen(port);
  await once(server, 'listening');
  return { close, port: server.address().port };
};
const show = (label, promise) => promise.then((r) => console.log(`${label}\t${r.body}`), (e) => console.log(`${label}\t${e.code ?? e.message}`));

const old = await open('옛 서버', 0);
const client = makeClient(`http://127.0.0.1:${old.port}`, 1000);
await show('처음', client.get('/0'));
const slow = show('진행 중', client.get('/300'));
await sleep(50);
const closed = old.close(5000);
await sleep(50);
await open('새 서버', old.port);
await show('종료 신호 뒤', client.get('/0'));
await Promise.all([slow, closed]);
await show('제한 시간 초과', client.get('/3000'));
await show('그다음', client.get('/0'));
process.exit(0);
