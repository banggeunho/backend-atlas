import http from 'node:http';
import { once } from 'node:events';
import { PAGES, tagsOf } from './catalog.mjs';

const TAG_HEADER = 'cache-tag';
const pages = new Map(PAGES.map((page) => [page.path, page]));

const listen = async (handler) => {
  const server = http.createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
};

export const startOrigin = async (catalog) => {
  let requests = 0;
  const server = await listen((req, res) => {
    requests += 1;
    const page = pages.get(req.url);
    res.setHeader(TAG_HEADER, tagsOf(page).join(', '));
    res.end(catalog.render(page));
  });
  return { ...server, requests: () => requests };
};

const load = async (origin, cache, path) => {
  const response = await fetch(origin + path);
  const body = await response.text();
  cache.put(path, body, response.headers.get(TAG_HEADER));
  return body;
};

export const startEdge = (origin, cache) =>
  listen(async (req, res) => res.end(cache.get(req.url)?.body ?? (await load(origin, cache, req.url))));
