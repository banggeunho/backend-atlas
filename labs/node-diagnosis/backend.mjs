import { createServer } from 'node:http';

// DB와 배송비 서버를 흉내 낸다. /set으로 답하는 시간을 바꾸고, ramp가 있으면 1초마다 그만큼 늦어진다.
const delays = { db: 5, ship: 20 };
let ramp = { startedAt: 0, perSecond: 0, max: 0 };
const shipDelay = () => {
  if (!ramp.perSecond) return delays.ship;
  const seconds = (Date.now() - ramp.startedAt) / 1_000;
  return Math.min(delays.ship + seconds * ramp.perSecond, ramp.max);
};
const set = (params) => {
  for (const name of ['db', 'ship']) delays[name] = Number(params.get(name) ?? delays[name]);
  ramp = { startedAt: Date.now(), perSecond: Number(params.get('ramp') ?? 0), max: Number(params.get('max') ?? 0) };
};
const DELAYS = { '/db': () => delays.db, '/ship': shipDelay };
createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://backend');
  if (pathname === '/set') return response.end(String(set(searchParams) ?? 'ok'));
  const delay = DELAYS[pathname]?.();
  if (delay === undefined) return response.writeHead(404).end();
  setTimeout(() => response.end('ok'), delay);
}).listen(8081);
