import http from 'node:http';

const keepAliveTimeout = Number(process.env.KEEP_ALIVE_MS ?? 5000);
const server = http.createServer((req, res) => {
  req.resume();
  // 응답이 바로 끝나면 프록시가 방금 쓴 연결만 돌려써서 오래 쉰 연결이 쓰이지 않는다.
  setTimeout(() => res.end('ok'), 300);
});
server.keepAliveTimeout = keepAliveTimeout;
server.headersTimeout = keepAliveTimeout + 1000;
server.listen(3000, () => {
  console.log(`node ${process.version} keepAliveTimeout=${server.keepAliveTimeout} buffer=${server.keepAliveTimeoutBuffer}`);
});
