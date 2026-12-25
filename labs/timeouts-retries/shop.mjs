import http from 'node:http';

const timeoutMs = Number(process.env.RECOMMEND_TIMEOUT_MS);
const agent = new http.Agent({ keepAlive: true, maxSockets: 20 });

const call = (path, signal) =>
  new Promise((resolve, reject) => {
    const req = http.get(`http://gateway:8080${path}`, { agent, signal }, (res) => {
      res.resume();
      res.on('end', () => (res.statusCode === 200 ? resolve() : reject(new Error('http'))));
      res.on('error', reject);
    });
    req.on('error', reject);
    // 풀에서 기다리는 요청은 연결을 받을 때까지 error 이벤트가 오지 않으므로 signal을 직접 듣는다.
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
  });

const failureOf = (error, signal) => {
  if (signal?.aborted) return 'timeout';
  return error.message === 'http' ? 'http' : 'network';
};

const recommend = () => {
  const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
  return call('/recommend', signal).then(() => 'full', (error) => failureOf(error, signal));
};

const routes = {
  '/product': recommend,
  '/cart': () => call('/cart').then(() => 'full'),
  '/config': async () => `타임아웃 ${timeoutMs ? `${timeoutMs}ms` : '없음'}`,
};

http
  .createServer(async (req, res) => {
    try {
      res.end(await routes[req.url]());
    } catch {
      res.writeHead(502).end('error');
    }
  })
  .listen(3000);
