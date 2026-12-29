import pg from 'pg';
import { STRATEGIES } from './strategies.mjs';

const STOCK = 100;
const ORDERS = 200;
const CONNECTIONS = 20;
const RUNS = Number(process.env.RUNS ?? 1);

const pool = new pg.Pool({ max: CONNECTIONS });

const attempt = async (db, { isolation, order }) => {
  await db.query(`BEGIN ISOLATION LEVEL ${isolation}`);
  try {
    const result = await order(db);
    await db.query(result === 'sold' ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
};

const placeOrder = async (strategy, tally) => {
  const db = await pool.connect();
  try {
    let result = await attempt(db, strategy);
    while (result === 'retry') {
      tally.retry += 1;
      result = await attempt(db, strategy);
    }
    tally[result] += 1;
  } finally {
    db.release();
  }
};

const reset = async () => {
  await pool.query('TRUNCATE stock, orders');
  await pool.query('INSERT INTO stock (product_id, quantity, version) VALUES (1, $1, 1)', [STOCK]);
};

const readResult = async () => {
  const { rows } = await pool.query(
    'SELECT quantity, (SELECT count(*)::int FROM orders) AS sold FROM stock WHERE product_id = 1',
  );
  return rows[0];
};

const run = async (strategy) => {
  await reset();
  const tally = { sold: 0, soldOut: 0, retry: 0 };
  await Promise.all(Array.from({ length: ORDERS }, () => placeOrder(strategy, tally)));
  const { quantity, sold } = await readResult();
  return [strategy.name, sold, quantity, sold + quantity - STOCK, tally.soldOut, tally.retry];
};

// 연결을 미리 열어 두지 않으면 첫 방법만 주문이 띄엄띄엄 들어간다.
const openConnections = async () => {
  const clients = await Promise.all(Array.from({ length: CONNECTIONS }, () => pool.connect()));
  clients.forEach((client) => client.release());
};

const { rows } = await pool.query('SHOW server_version');
console.log(`PostgreSQL ${rows[0].server_version}, Node.js ${process.version}`);
console.log(`처음 재고 ${STOCK}, 주문 ${ORDERS}건, 연결 ${CONNECTIONS}개\n`);
console.log('방법\t팔림\t남음\t어긋남\t품절\t재시도');
await openConnections();
const runAll = async () => {
  for (const strategy of STRATEGIES) console.log((await run(strategy)).join('\t'));
};
for (let i = 0; i < RUNS; i += 1) await runAll();
await pool.end();
