import { createServer } from 'node:http';

const name = process.argv[2];

createServer((req, res) => res.end(name)).listen(8080);
