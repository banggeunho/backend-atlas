import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const WAIT_MS = 30;

createServer(async (_, res) => {
  await sleep(WAIT_MS);
  res.end('ok');
}).listen(8080);
