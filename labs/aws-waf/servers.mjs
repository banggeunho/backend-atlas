import http from 'node:http';
import { evaluate } from './engine.mjs';

const MAX_BODY = 64 * 1024;
const TIMEOUT_MS = 2000;

const readBody = async (stream) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
};

export const send = ({ body = '', ...options }) =>
  new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', agent: false, signal: AbortSignal.timeout(TIMEOUT_MS), ...options });
    request.on('response', (response) =>
      readBody(response).then((text) => resolve({ status: response.statusCode, body: text }), reject),
    );
    request.on('error', reject);
    request.end(body);
  });

// 처리 중 실패(본문 끊김, 뒤 서버 오류)는 502로 답해 호출이 멈춰 있지 않게 한다.
const serve = (handle) =>
  new Promise((resolve) => {
    const server = http.createServer((request, response) =>
      handle(request, response).catch((error) => response.writeHead(502).end(error.message)),
    );
    server.listen(0, '0.0.0.0', () => resolve({ server, port: server.address().port }));
  });

export const startApp = async () => {
  const received = [];
  const app = await serve(async (request, response) => {
    const body = await readBody(request);
    received.push({ url: request.url, bytes: Buffer.byteLength(body) });
    response.end('ok');
  });
  return { ...app, received };
};

const forward = async (request, body, options) => {
  const { connection, ...headers } = request.headers;
  return send({ method: request.method, path: request.url, headers, body, ...options });
};

export const startWaf = ({ upstreamPort, rules, bodyLimit = 16 * 1024, log = () => {} }) =>
  serve(async (request, response) => {
    const body = await readBody(request);
    const { method, headers, url } = request;
    const bytes = Buffer.from(body);
    // 규칙은 한도까지만 보고, 통과한 요청은 전체가 뒤 서버로 간다.
    const inspected = bytes.subarray(0, bodyLimit);
    const seen = {
      method,
      headers,
      // AWS의 UriPath처럼 쿼리 문자열을 뺀 경로만 규칙에 넘긴다.
      path: url.split('?')[0],
      body: inspected.toString(),
      bodyBytes: bytes.length,
      inspectedBytes: inspected.length,
      sourceIp: request.socket.remoteAddress,
    };
    const result = evaluate(rules(), seen);
    log(seen, result);
    if (result.action === 'BLOCK') return response.writeHead(403).end('blocked');
    const upstream = await forward(request, body, { port: upstreamPort });
    response.writeHead(upstream.status).end(upstream.body);
  });

// CDN 대역. 전용 헤더는 받은 값을 버리고 자신이 본 접속 주소로 덮어쓴다.
export const startCdn = ({ upstreamPort, edgeIp }) =>
  serve(async (request, response) => {
    const body = await readBody(request);
    request.headers['x-viewer-ip'] = request.socket.remoteAddress;
    const upstream = await forward(request, body, { port: upstreamPort, localAddress: edgeIp });
    response.writeHead(upstream.status).end(upstream.body);
  });

export const stop = (...parts) => parts.forEach(({ server }) => server.close());
