import http from 'node:http';
import { once } from 'node:events';

// 서버는 Keep-Alive: timeout=3을 알리고, 여유 1초를 더해 약 4초 뒤에 닫는다.
const server = http.createServer({ keepAliveTimeout: 3000 }, (req, res) => res.end('ok'));
await once(server.listen(0), 'listening');
const { port } = server.address();

const measure = async (agent) => {
  const [res] = await once(http.get({ port, agent }), 'response');
  const { socket } = res;
  await once(res.resume(), 'end');
  const idleFrom = Date.now();
  await once(socket, 'close');
  return `약 ${((Date.now() - idleFrom) / 1000).toFixed(1)}초`;
};

console.log(`Node.js ${process.version}, 서버의 keepAliveTimeout 3초`);
console.log('에이전트\t닫힌 때');
console.log(`timeout 없음\t${await measure(new http.Agent({ keepAlive: true }))}`);
console.log(`timeout 10초\t${await measure(new http.Agent({ keepAlive: true, timeout: 10_000 }))}`);
console.log(`기본 에이전트\t${await measure(http.globalAgent)}`);
server.close();
