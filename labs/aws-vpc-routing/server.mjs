import http from 'node:http';

const CHUNK = Buffer.alloc(1_000_000);

// 요청을 보낸 주소를 헤더로 돌려주고, /파일크기(MB)만큼 본문을 보낸다.
http.createServer(async (req, res) => {
  const megabytes = Number(req.url.slice(1));
  res.writeHead(200, { 'x-seen-ip': req.socket.remoteAddress, 'content-length': megabytes * CHUNK.length });
  for (let i = 0; i < megabytes; i += 1) {
    if (!res.write(CHUNK)) await new Promise((resolve) => res.once('drain', resolve));
  }
  res.end();
}).listen(80, '0.0.0.0', () => console.log('ready'));
