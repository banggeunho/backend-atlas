import { setImmediate as yieldToLoop } from 'node:timers/promises';
import { priceAll } from './catalog.mjs';

const PAGE = 50;
const CHUNK = 100;

export const whole = ({ products, promotions }) => JSON.stringify(priceAll(products, promotions));

export const page = ({ products, promotions }) => JSON.stringify(priceAll(products.slice(0, PAGE), promotions));

export async function split({ products, promotions }) {
  const parts = [];
  for (let i = 0; i < products.length; i += CHUNK) {
    const rows = priceAll(products.slice(i, i + CHUNK), promotions);
    parts.push(JSON.stringify(rows).slice(1, -1));
    await yieldToLoop();
  }
  return `[${parts.join(',')}]`;
}
