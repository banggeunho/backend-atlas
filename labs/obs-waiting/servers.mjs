// 손님 40명이 같은 행을 고친다. 연결의 합만 늘리며 어디서 기다리는지 잰다. 컨테이너 안에서 쓴다.
import { pg, report, sleep } from '../tx-common/session.mjs';

const [connections] = process.argv.slice(2).map(Number);
const [PEOPLE, TURNS] = [40, 8];
const pool = new pg.Pool({ max: connections });
const sums = { pool: 0, lock: 0, all: 0 };
const timed = async (place, work) => {
  const from = performance.now();
  try { return await work(); } finally { sums[place] += performance.now() - from; }
};
const useCoupon = () => timed('all', async () => {
  const client = await timed('pool', () => pool.connect());
  try {
    await client.query('BEGIN');
    await timed('lock', () => client.query('UPDATE orders SET n = n + 1 WHERE id = 1'));
    await sleep(20);
    await client.query('COMMIT');
  } finally { client.release(); }
});
await Promise.all(Array.from({ length: connections }, () => pool.query('SELECT pg_sleep(0.1)')));
const from = performance.now();
await Promise.all(Array.from({ length: PEOPLE }, async () => { for (let i = 0; i < TURNS; i += 1) await useCoupon(); }));
const count = PEOPLE * TURNS;
report({ perSecond: Math.round(count / ((performance.now() - from) / 1000)), ...Object.fromEntries(Object.entries(sums).map(([place, sum]) => [place, Math.round(sum / count)])) });
await pool.end();
