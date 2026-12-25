import http from 'node:http';
import { joinAsRouter, narrow, ready, shape, stats } from './link.mjs';

const { near, far } = await joinAsRouter();

const routes = {
  // 양방향에 RTT의 절반씩 지연을 넣는다. 손실과 속도 제한은 파일이 가는 방향에만 건다.
  '/shape': ({ delay, loss, rate }) => {
    shape(near, { delay });
    shape(far, { delay, loss, rate });
    return 'ok';
  },
  '/narrow': (options) => narrow(far, options) ?? 'ok',
  '/stats': () => stats(far),
};

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://router');
    res.end(routes[url.pathname](Object.fromEntries(url.searchParams)));
  })
  .listen(9000, ready);
