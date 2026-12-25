import http from 'node:http';
import { join, ROUTER, SERVER } from './link.mjs';

const LIMIT_MS = 60_000;

export class TimeLimitError extends Error {}

join('10.91.2.2', '10.91.1.0', ROUTER);

const read = ({ host, port, path, agent, limit = LIMIT_MS }) =>
  new Promise((resolve, reject) => {
    const started = performance.now();
    let connected = started;
    const req = http.get({ host, port, path, agent }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () => {
        const ended = performance.now();
        resolve({
          body: Buffer.concat(chunks),
          status: res.statusCode,
          reused: req.reusedSocket,
          connectMs: connected - started,
          responseMs: ended - connected,
          ms: ended - started,
        });
      });
    });
    const timer = setTimeout(() => req.destroy(new TimeLimitError(`${limit}ms 안에 끝나지 않음`)), limit);
    req.on('close', () => clearTimeout(timer));
    req.on('socket', (s) => s.connecting && s.once('connect', () => (connected = performance.now())));
    req.on('error', reject);
  });

export const router = async (path) => (await read({ host: ROUTER, port: 9000, path })).body.toString();

export const setLink = ({ rtt, loss = 0, rate = 100 }) =>
  router(`/shape?delay=${rtt / 2}&loss=${loss}&rate=${rate}`);

export const dropped = async () => Number((await router('/stats')).match(/dropped (\d+)/)[1]);

const number = (text, pattern) => Number(text.match(pattern)?.[1] ?? 0);

const parse = (text) => ({
  algorithm: text.match(/\b(cubic|reno|bbr)\b/)?.[1],
  cwnd: number(text, / cwnd:(\d+)/),
  unacked: number(text, / unacked:(\d+)/),
  retrans: number(text, / retrans:\d+\/(\d+)/),
  mss: number(text, / mss:(\d+)/),
  sndWnd: number(text, / snd_wnd:(\d+)/),
});

export const server = async (path) => (await read({ host: SERVER, port: 9000, path })).body.toString();

// 마지막 호출 뒤에 서버가 기록한 소켓 상태와 HyStart 누적 횟수
export const serverState = async () => {
  const { sockets, hystart } = JSON.parse(await server('/state'));
  return { hystart, samples: sockets.filter((text) => text.includes('cwnd:')).map(parse) };
};

export const download = async (bytes, agent, query = '', limit = undefined) => {
  const result = await read({ host: SERVER, port: 8080, path: `/${bytes}${query}`, agent, limit });
  const { body, status } = result;
  if (status !== 200 || body.length !== bytes) throw new Error(`잘못된 응답: ${status}, ${body.length}바이트`);
  return result;
};

export const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
export const row = (...cells) => console.log(cells.join('\t'));
