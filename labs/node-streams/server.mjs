import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { METHODS } from './methods.mjs';
import { createWatch, readOrders } from './orders.mjs';

// METHOD로 정한 방법으로 주문을 내려 준다. 0.1초마다 메모리를 읽고 0.5초마다 최댓값을 남긴다.
const MIB = 1024 * 1024;
const method = METHODS[process.env.METHOD];
if (!method) throw new Error(`METHOD가 틀림: ${process.env.METHOD}`);

const watch = createWatch();
const peak = { heap: 0, external: 0, rss: 0, container: 0 };
const readContainer = () => Number(readFileSync('/sys/fs/cgroup/memory.current', 'utf8'));
const sample = () => {
  const { heapUsed, external, rss } = process.memoryUsage();
  const now = { heap: heapUsed, external, rss, container: readContainer() };
  for (const key of Object.keys(peak)) peak[key] = Math.max(peak[key], Math.round(now[key] / MIB));
};
let startedAt;
const report = () => {
  if (startedAt) console.log(JSON.stringify({ ms: Math.round(performance.now() - startedAt), ...watch, ...peak }));
};
setInterval(sample, 100);
setInterval(report, 500);

const download = async (url, response) => {
  startedAt ??= performance.now();
  const rows = Number(url.searchParams.get('rows'));
  try {
    await method(readOrders(rows, watch), response);
  } catch (error) {
    console.log(JSON.stringify({ stopped: error.code ?? error.message }));
  }
};

createServer((request, response) => {
  const url = new URL(request.url, 'http://server');
  if (url.pathname === '/health') return response.end('ok');
  return download(url, response);
}).listen(8080);
