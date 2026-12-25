import { setTimeout as sleep } from 'node:timers/promises';
import { createOrderApp } from './order-app.mjs';

const { MAX_QUEUE, CHECK_DEADLINE } = process.env;

createOrderApp({
  maxQueue: MAX_QUEUE ? Number(MAX_QUEUE) : Infinity,
  needMs: CHECK_DEADLINE === '1' ? 450 : -Infinity,
  work: () => sleep(100),
}).listen(3000);
