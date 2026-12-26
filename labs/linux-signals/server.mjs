import { createServer } from 'node:http';
import { milliseconds, oneOf } from './settings.mjs';
import { basicOnTerm, closeOnly, finishOnTerm } from './shutdown.mjs';

const WORK_MS = milliseconds('WORK_MS', process.env.WORK_MS || 2_000);
const LIMIT_MS = milliseconds('LIMIT_MS', process.env.LIMIT_MS || 25_000);
const prepare = oneOf('ON_TERM', process.env.ON_TERM || 'finish', { finish: finishOnTerm, basic: basicOnTerm, close: closeOnly, none: () => {} });

// 주문을 처리하며 DB와 결제사를 기다리는 시간을 타이머로 대신한다.
const order = (response) => setTimeout(() => response.end('ordered'), WORK_MS);

const server = createServer((request, response) => (request.url === '/health' ? response.end('ok') : order(response)));
prepare(server, LIMIT_MS);
server.listen(3000, () => console.log('ready'));
