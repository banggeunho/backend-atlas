import { parentPort } from 'node:worker_threads';
import { createCatalog } from './catalog.mjs';
import { whole } from './feed.mjs';

const catalog = createCatalog();
parentPort.on('message', ({ id, products }) => {
  const body = new TextEncoder().encode(whole(products ? { ...catalog, products } : catalog));
  parentPort.postMessage({ id, body }, [body.buffer]);
});
parentPort.postMessage({ ready: true });
