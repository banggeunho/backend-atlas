import http from 'node:http';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { readEvidence } from './evidence.mjs';
import { createPool } from './pool.mjs';
import { positiveInteger } from './settings.mjs';

const WORKERS = positiveInteger('WORKERS', process.env.WORKERS ?? os.availableParallelism());
const PIECES = positiveInteger('PIECES', process.env.PIECES);
const PIECE_CPU_MS = positiveInteger('PIECE_CPU_MS', process.env.PIECE_CPU_MS);
const run = createPool(WORKERS, () => new Worker(new URL('./worker.mjs', import.meta.url)));

const ROUTES = {
  // 메모리의 값을 돌려주기만 하는 가벼운 요청
  '/stock': () => ({ stock: 3 }),
  // 가격 재계산 한 번을 조각으로 나눠 워커에 맡긴다.
  '/recalculate': async () => {
    await Promise.all(Array.from({ length: PIECES }, () => run(PIECE_CPU_MS)));
    return { pieces: PIECES };
  },
  '/evidence': readEvidence,
};

const respond = async (request, response) => {
  const work = ROUTES[request.url];
  if (!work) return response.writeHead(404).end();
  try {
    response.end(JSON.stringify(await work()));
  } catch (error) {
    console.error(error);
    response.writeHead(500).end();
  }
};

http.createServer(respond).listen(3000, () => console.log('ready'));
