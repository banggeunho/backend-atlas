import http from 'node:http';

const delay = Number(process.env.DELAY_MS);
http.createServer((req, res) => setTimeout(() => res.end('ok'), delay)).listen(3000);
