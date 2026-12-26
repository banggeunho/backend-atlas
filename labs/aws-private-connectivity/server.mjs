import http from 'node:http';

const [name] = process.argv.slice(2);

// 어느 서버가 답했고 누가 보낸 것으로 보였는지 돌려준다.
http.createServer((req, res) => res.end(JSON.stringify({ name, seen: req.socket.remoteAddress })))
  .listen(80, '0.0.0.0', () => console.log('ready'));
