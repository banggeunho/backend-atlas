import { pbkdf2 } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { promisify } from 'node:util';
import { startEvidence } from './evidence.mjs';

const REPORT_MS = 200;
const HASH_ROUNDS = 300_000;
const hash = promisify(pbkdf2);
const agent = new http.Agent({ keepAlive: true });
let finish;

const calculate = (ms) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};

const recommend = () =>
  new Promise((resolve, reject) => {
    const request = http.get(process.env.RECOMMEND_URL, { agent, timeout: 5_000 }, (response) => {
      response.resume().once('end', () => resolve('recommended')).once('error', reject);
    });
    request.once('timeout', () => request.destroy(new Error('추천 서버가 답하지 않음'))).once('error', reject);
  });

const ROUTES = {
  '/health': () => 'ok',
  '/image': async () => (await readFile('server.mjs')).length,
  '/recommend': recommend,
  '/report': () => calculate(REPORT_MS),
  '/login': () => hash('password', 'salt', HASH_ROUNDS, 64, 'sha512').then(() => 'ok'),
  '/evidence/start': () => {
    finish = startEvidence();
  },
  '/evidence/finish': () => finish(),
};

http.createServer(async (request, response) => {
  try {
    response.end(JSON.stringify((await ROUTES[request.url]()) ?? null));
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
}).listen(3000);
