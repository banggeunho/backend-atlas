import http from 'node:http';
import { json } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';

const REQUEST_LIMIT_MS = 5000;
const READY_LIMIT_MS = 30000;
const agent = new http.Agent({ keepAlive: true, maxSockets: 100 });

export const get = (port, path, cookies = {}) =>
  new Promise((resolve, reject) => {
    const cookie = Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ');
    const options = { host: 'cache', port, path, agent, headers: { cookie }, signal: AbortSignal.timeout(REQUEST_LIMIT_MS) };
    http.get(options, (res) => {
      if (res.statusCode !== 200) return reject(new Error(`${port}${path}: ${res.statusCode}`));
      const setCookie = res.headers['set-cookie']?.[0];
      json(res).then((body) => resolve({ body, setCookie, cache: res.headers['x-cache-status'] }), reject);
    }).on('error', reject);
  });

export const takeOriginCount = async () => {
  const res = await fetch('http://origin:3001', { signal: AbortSignal.timeout(REQUEST_LIMIT_MS) });
  return Number(await res.text());
};

// 준비를 확인하는 요청은 측정에 쓰지 않는 경로 문자열로 보낸다
export const waitUntilReady = async () => {
  const deadline = Date.now() + READY_LIMIT_MS;
  while (!(await get(8081, '/products?category=ready').catch(() => null))) {
    if (Date.now() > deadline) throw new Error('캐시를 거친 200 응답을 확인하지 못했다');
    await sleep(200);
  }
  await takeOriginCount();
};

export const close = () => agent.destroy();
