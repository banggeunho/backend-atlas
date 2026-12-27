import { lookup, resolve4 } from 'node:dns';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { promisify } from 'node:util';
import { call } from './call.mjs';
import { hashPassword } from './hash.mjs';
import { createLimit, readLimit } from './limit.mjs';

const HOST = 'points';
const { address } = await promisify(lookup)(HOST, { family: 4 });
const keepAlive = new http.Agent({ keepAlive: true });
const limit = createLimit(readLimit(process.env.HASH_LIMIT));

const viaResolve = (hostname, options, callback) =>
  resolve4(hostname, (error, addresses) => {
    if (error) return callback(error);
    if (options.all) return callback(null, addresses.map((found) => ({ address: found, family: 4 })));
    callback(null, addresses[0], 4);
  });

const timed = async (work) => {
  const startedAt = performance.now();
  const result = await work();
  return JSON.stringify({ result, ms: performance.now() - startedAt });
};

const ROUTES = {
  '/health': () => 'ok',
  '/login': () => limit.run(hashPassword).then(() => 'ok'),
  '/call/name': () => timed(() => call({ host: HOST, agent: false })),
  '/call/resolve': () => timed(() => call({ host: HOST, agent: false, lookup: viaResolve })),
  '/call/ip': () => timed(() => call({ host: address, agent: false })),
  '/call/reuse': () => timed(() => call({ host: HOST, agent: keepAlive })),
  '/call/file': () => timed(() => readFile('member.mjs').then(() => 'ok')),
};

// 쉬는 연결을 재는 도중에 닫으면 클라이언트의 다음 요청이 끊길 수 있어 길게 둔다.
http.createServer({ keepAliveTimeout: 60_000 }, async (request, response) => {
  try {
    response.end(await ROUTES[request.url]());
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
}).listen(3000);
