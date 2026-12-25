import http from 'node:http';

let hits = 0;
const count = (res) => res.end(String(hits));
const fail = (res) => {
  hits += 1;
  res.writeHead(503).end();
};
http.createServer((req, res) => (req.url === '/hits' ? count(res) : fail(res))).listen(3000);
