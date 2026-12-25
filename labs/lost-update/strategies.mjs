import { setTimeout as sleep } from 'node:timers/promises';

const WORK_MS = 5;
const SERIALIZATION_FAILURE = '40001';
const READ = 'SELECT stock, version FROM products WHERE id = 1';

const work = () => sleep(WORK_MS);
const insertOrder = (db) => db.query('INSERT INTO orders (product_id) VALUES (1)');

const readThenWrite = (readSql) => async (db) => {
  const { stock } = (await db.query(readSql)).rows[0];
  if (stock < 1) return 'soldOut';
  await work();
  await db.query('UPDATE products SET stock = $1 WHERE id = 1', [stock - 1]);
  await insertOrder(db);
  return 'sold';
};

const atomicUpdate = async (db) => {
  await work();
  const { rowCount } = await db.query('UPDATE products SET stock = stock - 1 WHERE id = 1 AND stock >= 1');
  if (rowCount === 0) return 'soldOut';
  await insertOrder(db);
  return 'sold';
};

const versionCheck = async (db) => {
  const { stock, version } = (await db.query(READ)).rows[0];
  if (stock < 1) return 'soldOut';
  await work();
  const { rowCount } = await db.query(
    'UPDATE products SET stock = $1, version = version + 1 WHERE id = 1 AND version = $2',
    [stock - 1, version],
  );
  if (rowCount === 0) return 'retry';
  await insertOrder(db);
  return 'sold';
};

const retryOnConflict = (order) => async (db) => {
  try {
    return await order(db);
  } catch (error) {
    if (error.code !== SERIALIZATION_FAILURE) throw error;
    return 'retry';
  }
};

export const STRATEGIES = [
  { name: '그냥 읽고 쓰기', isolation: 'READ COMMITTED', order: readThenWrite(READ) },
  { name: '조건 단 UPDATE', isolation: 'READ COMMITTED', order: atomicUpdate },
  { name: 'FOR UPDATE', isolation: 'READ COMMITTED', order: readThenWrite(`${READ} FOR UPDATE`) },
  { name: '버전 열', isolation: 'READ COMMITTED', order: versionCheck },
  { name: 'REPEATABLE READ', isolation: 'REPEATABLE READ', order: retryOnConflict(readThenWrite(READ)) },
];
