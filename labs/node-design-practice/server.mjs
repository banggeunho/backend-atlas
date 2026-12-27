import { createClient, listen } from './http.mjs';
import { placeOrder } from './order.mjs';
import { createConverter } from './photo.mjs';
import { createPool } from './pool.mjs';
import { createStore } from './queue.mjs';
import { readUsage } from './usage.mjs';

const { MODE, SIZE = '2', ROLE = 'order' } = process.env;
const LINE = 10;

const parse = ([id, width = '4000', height = '3000']) => ({ id: Number(id), width: Number(width), height: Number(height) });
const createWorkers = () =>
  createPool({ file: new URL('./photo-worker.mjs', import.meta.url), size: Number(SIZE), maxWaiting: LINE });
const always = () => true;
// 어느 구성이든 변환이 끝난 때를 같은 방법으로 남긴다. run.sh가 잰 구간의 줄만 센다.
const counted = (convert) => async (photo) => {
  const result = await convert(photo);
  console.log(`변환 끝 ${Date.now()}`);
  return result;
};

// 사진을 받았을 때 어디에서 변환하는지만 다르다.
const PLACES = {
  none: () => ({ isReady: always }),
  main: () => {
    const convert = createConverter();
    for (let id = 0; id < 4; id += 1) convert(parse([id]));
    const run = counted(convert);
    return { isReady: always, photo: async (...path) => ({ body: await run(parse(path)) }) };
  },
  workers: () => {
    const pool = createWorkers();
    const run = counted(pool.run);
    return { isReady: pool.isReady, photo: async (...path) => ({ body: await run(parse(path)) }) };
  },
  remote: () => {
    const client = createClient(5_000);
    return { isReady: always, photo: (...path) => client.send('POST', 'converter', `/photo/${path.join('/')}`) };
  },
  queue: () => {
    const client = createClient(5_000);
    return { isReady: always, photo: (...path) => client.send('POST', 'queue', `/jobs/${path.join('/')}`) };
  },
};

const serveOrders = () => {
  const { isReady, photo } = PLACES[MODE]();
  for (let id = 0; id < 20; id += 1) placeOrder(id);
  listen({
    'GET health': async () => ({ status: isReady() ? 200 : 503 }),
    'GET usage': async () => ({ body: await readUsage() }),
    'POST order': async (id) => ({ body: await placeOrder(Number(id)) }),
    'POST photo': photo,
  });
};

const serveConverter = () => {
  const pool = createWorkers();
  const run = counted(pool.run);
  listen({
    'GET health': async () => ({ status: pool.isReady() ? 200 : 503 }),
    'GET usage': async () => ({ body: await readUsage() }),
    'POST photo': async (...path) => ({ body: await run(parse(path)) }),
  });
};

// 큐에서 워커 수만큼만 꺼내고, 끝난 것만 지운다.
const pullJobs = () => {
  const client = createClient(5_000);
  const pool = createWorkers();
  const run = counted(pool.run);
  const takeOne = async () => {
    const { status, body } = await client.send('GET', 'queue', '/take');
    if (status !== 200) return new Promise((resolve) => setTimeout(resolve, 20));
    const job = JSON.parse(body);
    await run(parse(job.path));
    await client.send('POST', 'queue', `/done/${job.key}`);
  };
  const loop = async () => {
    while (true) await takeOne().catch((error) => console.error('작업 실패', error.message));
  };
  listen({
    'GET health': async () => ({ status: pool.isReady() ? 200 : 503 }),
    'GET usage': async () => ({ body: await readUsage() }),
  });
  for (let i = 0; i < Number(SIZE); i += 1) loop();
};

const serveQueue = () => {
  const store = createStore();
  listen({
    'GET health': async () => ({}),
    'GET left': async () => ({ body: store.counts() }),
    'GET take': async () => {
      const job = store.take();
      return job ? { body: job } : { status: 204, body: '' };
    },
    'POST jobs': async (...path) => {
      store.add(path);
      return { status: 202 };
    },
    'POST done': async (key) => store.done(Number(key)) ?? {},
  });
};

({ order: serveOrders, converter: serveConverter, puller: pullJobs, queue: serveQueue })[ROLE]();
