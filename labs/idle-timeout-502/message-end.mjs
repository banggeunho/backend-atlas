import net from 'node:net';
import http from 'node:http';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';

// 응답 바이트를 그대로 쓰고 바로 연결을 닫는 서버. 본문은 'hello world'(11바이트)여야 한다.
const RESPONSES = {
  '/length/full': 'Content-Length: 11\r\n\r\nhello world',
  '/length/cut': 'Content-Length: 11\r\n\r\nhello',
  '/chunked/full': 'Transfer-Encoding: chunked\r\n\r\nb\r\nhello world\r\n0\r\n\r\n',
  '/chunked/cut': 'Transfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n',
  '/close/full': 'Connection: close\r\n\r\nhello world',
  '/close/cut': 'Connection: close\r\n\r\nhello',
};

const server = net.createServer(async (socket) => {
  const [request] = await once(socket, 'data');
  const path = request.toString().split(' ')[1];
  socket.end(`HTTP/1.1 200 OK\r\n${RESPONSES[path]}`);
});
await once(server.listen(0), 'listening');
const { port } = server.address();

const read = async (path) => {
  const [res] = await once(http.get({ port, path, agent: false }), 'response');
  return text(res).then((body) => `정상 종료, ${body}`, (err) => `오류 ${err.code}`);
};

console.log(`Node.js ${process.version}`);
console.log('끝을 아는 방법\t다 보냄\t중간에 끊음');
for (const [name, kind] of [['Content-Length', 'length'], ['chunked', 'chunked'], ['연결 종료', 'close']]) {
  console.log(`${name}\t${await read(`/${kind}/full`)}\t${await read(`/${kind}/cut`)}`);
}
server.close();

// 본문을 읽지 않고 다음 요청을 보내면 연결을 재사용하는지 센다.
const countConnections = async (drain) => {
  let connections = 0;
  const big = http.createServer((req, res) => res.end('x'.repeat(5_000_000)));
  big.on('connection', () => { connections += 1; });
  await once(big.listen(0), 'listening');
  const agent = new http.Agent({ keepAlive: true });
  for (let i = 0; i < 3; i += 1) {
    const [res] = await once(http.get({ port: big.address().port, agent }), 'response');
    if (drain) await text(res);
    await sleep(50);
  }
  agent.destroy();
  big.close();
  return connections;
};

console.log(`\n요청 3번에 맺은 연결: 끝까지 읽음 ${await countConnections(true)}개, 읽지 않음 ${await countConnections(false)}개`);
