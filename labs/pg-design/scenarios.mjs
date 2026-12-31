// 설계 연습의 어림에 쓰는 크기와 접근 횟수를 잰다. 시간은 재지 않는다.
import { runFile } from '../pg-common/pg.mjs';

export const SETTINGS = { autovacuum: 'off', max_wal_size: '256MB', jit: 'off', max_parallel_workers_per_gather: 0 };
export const SMALL_SELLER = 9;
export const RELATIONS = {
  orders: ['orders', 'orders_pkey', 'orders_seller', 'orders_customer', 'orders_no'],
  order_item: ['order_item', 'order_item_pkey', 'order_item_order'],
};

// 서비스에서처럼 인덱스를 먼저 만들고 행을 넣는다.
export const load = async (server, db, rows) => {
  await db.query('DROP TABLE IF EXISTS orders, order_item');
  runFile(server, 'schema.sql', { tables: 'orders,order_item' });
  await db.query('CREATE INDEX orders_seller ON orders (seller_id, created_at, id)');
  await db.query('CREATE INDEX orders_customer ON orders (customer_id, created_at, id)');
  await db.query('CREATE UNIQUE INDEX orders_no ON orders (order_no)');
  await db.query('CREATE INDEX order_item_order ON order_item (order_id)');
  runFile(server, 'load.sql', { tables: 'orders,order_item', order_rows: rows });
};

export const pagesOf = async (db, names) => {
  const pages = [];
  for (const name of names) pages.push(Number(await db.value(`SELECT pg_relation_size('${name}') / 8192`)));
  return pages;
};

// 주문이 한 해에 12건뿐인 판매자를 만들고, 초안의 인덱스(시각 먼저)도 둔다.
export const addSmallSeller = async (db, rows) => {
  await db.query('DROP TABLE order_item');
  await db.query(`UPDATE orders SET seller_id = ${SMALL_SELLER} WHERE id % ${Math.floor(rows / 12)} = 1 AND id <= ${rows - rows % 12}`);
  // 고친 행이 테이블 끝에 모이므로 들어온 순서로 되돌린다.
  await db.query('CLUSTER orders USING orders_pkey');
  await db.query('CREATE INDEX orders_time ON orders (created_at, seller_id, id)');
  await db.query('VACUUM (ANALYZE) orders');
};

const accesses = async (db, sql) => {
  const explain = `EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY OFF) ${sql}`;
  await db.query(explain);
  const plan = (await db.query(explain)).map((row) => row.join('|')).join('\n');
  const line = plan.match(/Buffers: shared(.*)/)[1];
  return { count: [...line.matchAll(/(?:hit|read)=(\d+)/g)].reduce((total, [, n]) => total + Number(n), 0), plan };
};

const firstScreen = (column, value) => `SELECT id, created_at, total_amount FROM orders WHERE ${column} = ${value} ORDER BY created_at DESC, id DESC LIMIT 20`;

// 판매자를 앞에 둔 인덱스를 잠시 없애 초안의 접근을 센다.
export const listAccesses = async (db) => {
  const customer = await accesses(db, firstScreen('customer_id', 500));
  const chosen = await accesses(db, firstScreen('seller_id', SMALL_SELLER));
  await db.query('BEGIN');
  await db.query('DROP INDEX orders_seller');
  await db.query('SET LOCAL enable_seqscan = off');
  await db.query('SET LOCAL enable_bitmapscan = off');
  const draft = await accesses(db, firstScreen('seller_id', SMALL_SELLER));
  await db.query('ROLLBACK');
  return { draft, chosen, customer };
};
