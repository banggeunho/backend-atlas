import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const SLOW_MS = 1000;
let served = 0;

const cookiesOf = (req) =>
  Object.fromEntries((req.headers.cookie ?? '').split('; ').filter(Boolean).map((pair) => pair.split('=')));

const PAGES = {
  // 카테고리와 통화에 따라서만 달라진다
  '/products': ({ query, cookies }) => ({
    headers: { 'Cache-Control': 'max-age=60' },
    body: { category: query.get('category'), currency: cookies.currency },
  }),
  // 회원마다 다르고, 세션을 연장하려고 Set-Cookie도 보낸다
  '/me': ({ cookies }) => ({
    headers: { 'Cache-Control': 'private, no-store', 'Set-Cookie': `session=${cookies.session}` },
    body: { member: cookies.session },
  }),
  '/slow': async () => {
    await sleep(SLOW_MS);
    return { headers: { 'Cache-Control': 'max-age=60' }, body: { ok: true } };
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://origin');
  const page = PAGES[url.pathname];
  if (!page) return res.writeHead(404).end();
  served += 1;
  const { headers, body } = await page({ query: url.searchParams, cookies: cookiesOf(req) });
  res.writeHead(200, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body));
});
server.listen(3000);

// 캐시를 거치지 않는 집계용 포트. 읽으면 0으로 되돌린다.
http.createServer((req, res) => {
  res.end(String(served));
  served = 0;
}).listen(3001);
