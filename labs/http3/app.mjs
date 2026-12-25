// nginx 뒤의 앱. 0-RTT로 온 요청 가운데 다시 실행하면 안 되는 것은 425로 돌려보낸다.
import http from 'node:http';

const REPLAY_SAFE = new Set(['/body']);

const pathOf = (req) => req.url.split('?')[0];

const isReplaySafe = (req) =>
  req.method === 'GET' && REPLAY_SAFE.has(pathOf(req));

// 헤더가 있으면 값이 이상하거나 여러 번 와도 0-RTT로 본다(RFC 8470 5.1절).
const isTooEarly = (req) =>
  'early-data' in req.headers && !isReplaySafe(req);

let orders = 0;

http.createServer((req, res) => {
  const seen = `HTTP/${req.httpVersion} early=${req.headers['early-data'] ?? '없음'}`;
  if (isTooEarly(req)) {
    res.writeHead(425).end(seen);
    return;
  }
  if (pathOf(req) === '/order') orders += 1;
  res.end(`${seen} orders=${orders}`);
}).listen(3000);
