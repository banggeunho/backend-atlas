// 대상 서버. 부모 프로세스가 fork로 띄우고, 준비 시간(ms)이 지나면 포트를 알린다.
import http from 'node:http';

const after = (ms, res, status) => setTimeout(() => res.writeHead(status).end(), ms);
const routes = {
  '/health': (_, res) => res.writeHead(200).end(),
  '/products': (_, res) => after(30, res, 200),
  '/report': (_, res) => after(2_000, res, 200),
  '/hang': () => {},
  '/drop': (req) => req.socket.destroy(),
  '/busy': (_, res) => after(5, res, 503),
};

const server = http.createServer((req, res) => routes[req.url](req, res));
server.keepAliveTimeout = 60_000;
setTimeout(() => server.listen({ port: 0, host: '127.0.0.1', backlog: Number(process.argv[3] ?? 511) }, () => process.send(server.address().port)), Number(process.argv[2] ?? 0));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
