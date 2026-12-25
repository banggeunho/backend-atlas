import http from 'node:http';
import { Overloaded, createGate } from './gate.mjs';

const json = (res, status, body, headers = {}) =>
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));

const readBudget = (value = '') => (/^[1-9]\d{0,4}$/.test(value) ? Number(value) : null);

// 과부하만 재는 서버라 주문과 멱등키는 저장하지 않는다
export const createOrderApp = ({ limit = 25, maxQueue, needMs, work }) => {
  const gate = createGate({ limit, maxQueue, needMs });
  let worked = 0;

  const run = async () => {
    await work();
    worked += 1;
  };

  const place = async (req, res) => {
    const budget = readBudget(req.headers['x-timeout-ms']);
    if (budget === null) return json(res, 400, { code: 'bad-timeout' });
    try {
      await gate(Date.now() + budget, run);
      return json(res, 202, { code: 'accepted' });
    } catch (error) {
      if (error instanceof Overloaded) return json(res, 503, { code: 'busy' }, { 'retry-after': '2' });
      return json(res, 500, { code: 'error' });
    }
  };

  const routes = new Map([
    ['/api/orders', ['POST', place]],
    ['/stats', ['GET', (req, res) => json(res, 200, { worked, ...gate.load() })]],
    ['/health', ['GET', (req, res) => res.end('ok')]],
  ]);

  return http.createServer((req, res) => {
    const [method, handle] = routes.get(req.url) ?? [];
    if (!handle) return json(res, 404, { code: 'not-found' });
    if (req.method !== method) return json(res, 405, { code: 'bad-method' }, { allow: method });
    return handle(req, res);
  });
};
