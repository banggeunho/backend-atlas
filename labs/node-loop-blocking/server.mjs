import http from 'node:http';
import { createCatalog } from './catalog.mjs';
import { startEvidence } from './evidence.mjs';
import { page, split, whole } from './feed.mjs';
import { startPricer } from './pricer.mjs';

const catalog = createCatalog();
const pricer = await startPricer();
let finish;
let blocking;

const block = (ms) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};

const ROUTES = {
  '/health': () => 'ok',
  '/feed/whole': () => whole(catalog),
  '/feed/page': () => page(catalog),
  '/feed/split': () => split(catalog),
  '/feed/worker-copy': () => pricer.ask({ products: catalog.products }),
  '/feed/worker': () => pricer.ask({}),
  '/block/start': (query) => {
    blocking = setInterval(block, Number(query.get('every')), Number(query.get('ms')));
  },
  '/block/stop': () => clearInterval(blocking),
  '/evidence/start': () => {
    finish = startEvidence();
  },
  '/evidence/finish': () => JSON.stringify(finish()),
};

// 쉬는 연결을 재는 도중에 닫으면 클라이언트의 다음 요청이 끊길 수 있어 길게 둔다.
http.createServer({ keepAliveTimeout: 60_000 }, async (request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://server');
  try {
    response.end(await ROUTES[pathname](searchParams));
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
}).listen(3000);
