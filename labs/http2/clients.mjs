// 본문을 끝까지 받아야 완료로 본다. 요청마다 제한 시간을 둔다.
import http from 'node:http';
import http2 from 'node:http2';
import { once } from 'node:events';

const LIMIT_MS = 10_000;
const SERVER = '10.231.71.10';
// 제어 요청이 손실 통계에 섞이지 않게 별도 네트워크를 쓴다.
const ROUTER = '10.231.72.2';

const toPath = (params) => `/?${new URLSearchParams(params)}`;

const finish = (stream, expected, resolve, reject) => {
  let received = 0;
  stream.on('data', (chunk) => { received += chunk.length; });
  stream.on('error', reject);
  stream.on('close', () => (received === expected ? resolve() : reject(new Error(`본문 ${received}바이트`))));
};

const requestH1 = (agent, params) => new Promise((resolve, reject) => {
  const signal = AbortSignal.timeout(LIMIT_MS);
  const req = http.get({ host: SERVER, port: 8081, path: toPath(params), agent, signal });
  req.on('response', (res) => finish(res, params.size, resolve, reject));
  req.on('error', reject);
});

const requestH2 = (session, params) => new Promise((resolve, reject) => {
  const signal = AbortSignal.timeout(LIMIT_MS);
  finish(session.request({ ':path': toPath(params) }, { signal }), params.size, resolve, reject);
});

export const openH1 = (connections) => {
  const agent = new http.Agent({ keepAlive: true, maxSockets: connections });
  return { get: (params) => requestH1(agent, params), close: () => agent.destroy() };
};

// 창의 기본값은 스트림과 연결 모두 65,535바이트다.
export const openH2 = async ({ streamWindow = 65_535, connectionWindow = 65_535 } = {}) => {
  const session = http2.connect(`http://${SERVER}:8082`, { settings: { initialWindowSize: streamWindow } });
  session.on('error', () => {});
  await once(session, 'connect');
  if (connectionWindow > 65_535) session.setLocalWindowSize(connectionWindow);
  return { get: (params) => requestH2(session, params), close: () => session.destroy() };
};

export const control = async (path) => {
  const res = await fetch(`http://${ROUTER}:8080${path}`, { signal: AbortSignal.timeout(LIMIT_MS) });
  if (!res.ok) throw new Error(`제어 요청 실패 ${res.status}`);
  return res.text();
};

export const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
