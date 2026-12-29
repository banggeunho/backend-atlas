// 가짜 판매처. 받은 요청을 자기 기록에 남겨, 우리 기록이 아니라 상대의 기록으로 센다.
import { createServer } from 'node:http';

const SECOND = 1000;

// 시간 창마다 perWindow개까지 받는다. 거절한 요청도 기록에 남는다.
export const windowLimit = (perWindow, clock = Date.now) => {
  let [opened, used] = [clock(), 0];
  return () => {
    if (clock() - opened >= SECOND) {
      opened += Math.floor((clock() - opened) / SECOND) * SECOND;
      used = 0;
    }
    used += 1;
    return used <= perWindow;
  };
};

// answer(request, url)가 { status, headers, body }를 돌려준다.
export const startVendor = async ({ allow = () => true, answer = () => ({ body: {} }), retryAfter = () => '1' } = {}) => {
  const log = [];
  let pausedUntil = 0;
  const reply = async (request, url) => {
    if (Date.now() < pausedUntil || !allow()) return { status: 429, headers: { 'retry-after': retryAfter(pausedUntil) } };
    return answer(request, url);
  };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://vendor');
    const entry = { at: Date.now(), path: url.pathname, use: request.headers['x-use'] };
    log.push(entry);
    const { status = 200, headers = {}, body } = await reply(request, url);
    entry.status = status;
    response.writeHead(status, { 'content-type': 'application/json', ...headers });
    response.end(body === undefined ? undefined : JSON.stringify(body));
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    log,
    // 이때부터 ms 동안 모든 요청에 429로 답한다.
    pause: (ms) => { pausedUntil = Date.now() + ms; return pausedUntil; },
    stop: () => { server.closeAllConnections(); return new Promise((resolve) => { server.close(resolve); }); },
  };
};
