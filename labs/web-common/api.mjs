// 상품 정보를 주는 가짜 API. 몇 번 불렸는지 센다.
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

export const startApi = async (answer, { delay = 0 } = {}) => {
  const hits = [];
  const server = createServer(async (request, response) => {
    hits.push(request.url);
    if (delay) await sleep(delay);
    response.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    response.end(JSON.stringify(await answer(new URL(request.url, 'http://x'), request)));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, hits, close: () => { server.close(); server.closeAllConnections(); } };
};
