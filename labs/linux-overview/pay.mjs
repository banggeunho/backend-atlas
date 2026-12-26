import http from 'node:http';
import { positiveInteger } from './settings.mjs';

const DELAY_MS = positiveInteger('DELAY_MS', process.env.DELAY_MS);
http.createServer((_, response) => setTimeout(() => response.end('paid'), DELAY_MS)).listen(3000);
