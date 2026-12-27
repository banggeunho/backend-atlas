// 진단 명령이 보여 주는 것과 남기는 것을 확인한다. 시간은 재지 않는다.
import { execFileSync } from 'node:child_process';
import { runFile } from '../pg-common/pg.mjs';

export const SETTINGS = {
  shared_preload_libraries: 'pg_stat_statements', autovacuum: 'off', max_wal_size: '256MB', jit: 'off',
  max_parallel_workers_per_gather: 0, max_parallel_maintenance_workers: 0,
};
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000 });

export const REVENUE = `SELECT sum(oi.quantity * oi.unit_price)
FROM orders o
JOIN order_item oi ON oi.order_id = o.id
WHERE o.seller_id = 8`;

// 6장과 같은 데이터: 주문을 옮긴 직후라 통계에 8번 판매자가 없다.
export const moveSeller = async (server, db) => {
  runFile(server, 'schema.sql', { tables: 'orders,order_item' });
  runFile(server, 'load.sql', { tables: 'orders,order_item' });
  await db.query('CREATE INDEX orders_seller ON orders (seller_id, created_at, id)');
  await db.query('CREATE INDEX order_item_order ON order_item (order_id)');
  await db.query('VACUUM ANALYZE');
  docker('cp', new URL('../pg-statistics/move-seller.sql', import.meta.url).pathname, `${server.name}:/tmp/move.sql`);
  docker('exec', server.name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-Xq', '-f', '/tmp/move.sql');
};

const EXPLAIN = 'EXPLAIN (ANALYZE, BUFFERS, COSTS ON, TIMING OFF, SUMMARY OFF)';
// 첫 실행에는 새 행을 확인하는 몫이 섞이므로 둘째 실행을 읽는다.
export const fullPlan = async (db, query) => {
  await db.query(`${EXPLAIN} ${query}`);
  return (await db.query(`${EXPLAIN} ${query}`)).map((row) => row.join('|')).join('\n').split('\nPlanning:')[0];
};

export const deadAfterRollback = async (db) => {
  await db.query('CREATE TABLE trial AS SELECT i AS id, 0 AS v FROM generate_series(1, 10000) AS i');
  const before = Number(await db.value("SELECT pg_relation_size('trial') / 8192"));
  await db.query('BEGIN');
  await db.query('EXPLAIN ANALYZE UPDATE trial SET v = 1');
  await db.query('ROLLBACK');
  await db.query('SELECT pg_stat_force_next_flush()');
  const [[dead]] = await db.query("SELECT n_dead_tup FROM pg_stat_user_tables WHERE relname = 'trial'");
  return { before, after: Number(await db.value("SELECT pg_relation_size('trial') / 8192")), dead: Number(dead), changed: Number(await db.value('SELECT count(*) FROM trial WHERE v = 1')) };
};

const waldir = async (db) => Number(await db.value('SELECT sum(size) FROM pg_ls_waldir()'));
const makeWal = (db) => db.query("SELECT count(pg_logical_emit_message(false, 'x', repeat(md5(i::text), 1000))) FROM generate_series(1, 14000) AS i");

// 아무도 받아 가지 않는 슬롯을 두고 WAL을 만든 뒤, 슬롯을 지우기 앞뒤의 크기를 본다.
export const idleSlot = async (db) => {
  await db.query("SELECT pg_create_physical_replication_slot('old_replica', true)");
  await makeWal(db);
  await db.query('CHECKPOINT');
  const kept = await waldir(db);
  const rows = await db.query('SELECT slot_name, active, wal_status, pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn) FROM pg_replication_slots');
  return { kept, rows };
};
export const dropSlot = async (db) => {
  await db.query("SELECT pg_drop_replication_slot('old_replica')");
  await db.query('CHECKPOINT');
  return waldir(db);
};
