import { createOrder } from './orders.mjs';
import { toCsv } from './csv.mjs';

// 주문 10만 건이 객체일 때와 CSV일 때 힙을 얼마나 쓰는지 잰다. 실행: node --expose-gc size.mjs
const ROWS = 100_000;
const heap = () => (global.gc(), process.memoryUsage().heapUsed);
const before = heap();
const orders = Array.from({ length: ROWS }, (_, i) => createOrder(i + 1));
const objects = heap() - before;
const csv = toCsv(orders);
console.log(JSON.stringify({ rows: orders.length, objectsPerRow: Math.round(objects / ROWS), csvBytesPerRow: Math.round(Buffer.byteLength(csv) / ROWS) }));
