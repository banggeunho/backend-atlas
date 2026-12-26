import { createServer } from 'node:http';

const name = process.argv[2];
let dbDown = false;

const routes = {
  '/healthz': () => 200,
  '/ready': () => (dbDown ? 503 : 200),
  '/products': () => (dbDown ? 500 : 200),
};

const app = createServer((req, res) => {
  res.statusCode = routes[req.url]?.() ?? 404;
  res.end(name);
});
app.listen(8080);

// 장애를 만드는 관리 포트
const faults = {
  '/die': () => {
    app.close();
    app.closeAllConnections();
  },
  '/db-down': () => {
    dbDown = true;
  },
};

createServer((req, res) => {
  faults[req.url]?.();
  res.end('ok');
}).listen(9000);
