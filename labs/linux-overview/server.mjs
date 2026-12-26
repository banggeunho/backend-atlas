import http from 'node:http';
import { readEvidence, readPageBytes } from './evidence.mjs';
import { positiveInteger } from './settings.mjs';
import { calculate, createFile, readAll, saveEach, waitFor } from './work.mjs';

const CATALOG = 'data/catalog';
const ORDERS = 'data/orders';
const CATALOG_MB = positiveInteger('CATALOG_MB', process.env.CATALOG_MB);
const SAVES = positiveInteger('SAVES', process.env.SAVES);
const PAGE_BYTES = readPageBytes();

// 이 장의 상황에 나오는 주문이다. 자원을 차례로 하나씩 지난다.
const placeOrder = async () => {
  await readAll(CATALOG);
  calculate(10);
  await saveEach(ORDERS, 1);
  await waitFor(process.env.PAY_URL);
  return 'ordered';
};

const ROUTES = {
  '/calculate/short': () => calculate(100),
  '/calculate/long': () => calculate(500),
  '/catalog': () => readAll(CATALOG),
  '/save': () => saveEach(ORDERS, SAVES),
  '/pay': () => waitFor(process.env.PAY_URL),
  '/evidence': () => readEvidence(PAGE_BYTES),
  '/order': placeOrder,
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

await createFile(CATALOG, CATALOG_MB);
http.createServer(respond).listen(3000, () => console.log('ready'));
