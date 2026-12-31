import { readFile } from 'node:fs/promises';
import { Agent, createServer } from 'node:http';
import v8 from 'node:v8';
import { call } from './call.mjs';
import { createCauses, makeItems } from './causes.mjs';
import { startEvidence } from './evidence.mjs';
import { createPool } from './pool.mjs';
import { createStages } from './stages.mjs';

// 주문 조회 서버다. 요청마다 파일 읽기 → DB 연결 빌리기 → 쿼리 → 배송비 조회를 차례로 하고 구간마다 시간을 잰다.
const { BACKEND, ITEMS = '0', KEEP_ORDERS = '', SHIP_TIMEOUT = '' } = process.env;
const shipAgent = new Agent({ keepAlive: true });
const pool = createPool({ max: 10, connect: () => new Agent({ keepAlive: true, maxSockets: 1 }) });
const query = (agent) => call(`${BACKEND}/db`, { agent });
const ship = (path = '/ship') =>
  call(`${BACKEND}${path}`, {
    agent: shipAgent,
    signal: SHIP_TIMEOUT ? AbortSignal.timeout(Number(SHIP_TIMEOUT)) : undefined,
  });
const causes = createCauses({ pool, ship, query });
const kept = [];
let shipping = 0;
let finish = () => ({});

const { timed, take } = createStages();
const countedShip = async () => {
  shipping += 1;
  try { return await ship(); } finally { shipping -= 1; }
};
const readOrder = async () => {
  await timed('file', () => readFile(new URL('./server.mjs', import.meta.url)));
  const connection = await timed('borrow', pool.acquire);
  try {
    await timed('query', () => query(connection));
  } finally {
    pool.release(connection);
  }
  const items = makeItems(Number(ITEMS));
  if (KEEP_ORDERS) kept.push(items);
  // 제한 시간을 넘기면 배송비 없이 답한다.
  const fee = await timed('ship', countedShip).catch(() => null);
  return { fee, last: items.at(-1) };
};
const ROUTES = {
  '/health': () => 'ok',
  '/order': readOrder,
  '/cause': (params) => { causes[params.get('name')](); },
  '/evidence/start': () => { take(); finish = startEvidence({ poolWaiting: pool.waitingCount }); },
  '/evidence/finish': () => ({ ...finish(), stages: take(), shipping, limit: Math.round(v8.getHeapStatistics().heap_size_limit / 1024 / 1024) }),
  '/evidence/turn': () => {
    const last = finish();
    finish = startEvidence({ poolWaiting: pool.waitingCount });
    return { ...last, stages: take(), shipping };
  },
};
createServer(async (request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://server');
  try {
    response.end(JSON.stringify((await ROUTES[pathname](searchParams)) ?? null));
  } catch (error) {
    console.error(error);
    response.writeHead(500).end(String(error));
  }
}).listen(8080);
