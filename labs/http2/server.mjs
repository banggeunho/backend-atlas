// 같은 응답을 HTTP/1.1(8081)과 평문 HTTP/2(8082)로 보낸다. 8080은 상태 확인용이다.
import http from 'node:http';
import http2 from 'node:http2';
import { execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';

execFileSync('ip', ['link', 'set', 'dev', 'eth0', 'gso_max_segs', '1']);

const reply = async (req, res) => {
  const { size = 0, wait = 0, mark } = Object.fromEntries(new URL(req.url, 'http://lab').searchParams);
  const body = Buffer.alloc(Number(size), 'a');
  if (mark) body.write('DROP-THIS-PACKET');
  if (Number(wait)) await sleep(Number(wait));
  res.writeHead(200, { 'content-length': body.length, 'x-app-protocol': `HTTP/${req.httpVersion}` });
  res.end(body);
};

const h1 = http.createServer({ keepAliveTimeout: 60_000 }, reply);
const countH1 = promisify(h1.getConnections.bind(h1));

h1.listen(8081);
http2.createServer(reply).listen(8082);
http.createServer(async (req, res) => res.end(String(await countH1()))).listen(8080);
