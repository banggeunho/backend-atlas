import http from 'node:http';
import { SPLITS } from './split.mjs';

const CHUNKS = 200;
const CHUNK_MS = 5;
const PROGRESS_MS = 100;

const issueCoupons = () => {
  const until = performance.now() + CHUNK_MS;
  while (performance.now() < until);
};

const issueAll = async (split) => {
  let progress = 0;
  const timer = setInterval(() => (progress += 1), PROGRESS_MS);
  const startedAt = performance.now();
  await split(CHUNKS, issueCoupons);
  const jobMs = performance.now() - startedAt;
  clearInterval(timer);
  return { jobMs, progress };
};

http.createServer(async (request, response) => {
  if (request.url === '/health') return response.end('ok');
  const split = SPLITS[request.url.slice('/issue/'.length)];
  if (!split) return response.writeHead(404).end();
  try {
    response.end(JSON.stringify(await issueAll(split)));
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
}).listen(3000);
