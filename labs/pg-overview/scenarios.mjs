// 주문이 든 페이지 한 장이 공유 버퍼와 데이터 파일에서 어떻게 달라지는지 본다. 시간은 재지 않는다.
import { execFileSync } from 'node:child_process';
import { connect, runFile, waitFor } from '../pg-common/pg.mjs';

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });

// background writer가 끼어들면 체크포인트 전에 파일에 쓰일 수 있어 끈다.
export const SETTINGS = { autovacuum: 'off', checkpoint_timeout: '30min', max_wal_size: '512MB', bgwriter_lru_maxpages: 0 };

export const ORDERS = 1_000_000;
const orderNo = (id) => `ORD-NEW-${id}`;

export const load = async (server, db) => {
  await db.query('CREATE EXTENSION pg_buffercache');
  await db.query('CREATE EXTENSION pg_walinspect');
  runFile(server, 'schema.sql', { tables: 'orders' });
  // 서비스에서처럼 인덱스가 있는 채로 주문을 넣는다. 나중에 만들면 판매자 인덱스가 훨씬 작다.
  await db.query('CREATE INDEX orders_seller_created ON orders (seller_id, created_at, id)');
  await db.query('CREATE UNIQUE INDEX orders_no ON orders (order_no)');
  runFile(server, 'load.sql', { tables: 'orders', order_rows: ORDERS });
  await db.query('CHECKPOINT');
};

export const clean = async (db) => {
  await db.query('VACUUM (FREEZE, ANALYZE) orders');
  await db.query('CHECKPOINT');
};

export const rebuildSellerIndex = (db) => db.query('REINDEX INDEX orders_seller_created');

// 작은 예: 앞의 주문만 새 테이블에 넣고 페이지마다 첫 번호, 끝 번호, 행 수를 본다.
export const smallTable = async (db, rows) => {
  await db.query('CREATE TABLE small (LIKE orders)');
  await db.query(`INSERT INTO small SELECT * FROM orders WHERE id <= ${rows} ORDER BY id`);
  const pages = await db.query('SELECT min(id), max(id), count(*) FROM small GROUP BY (ctid::text::point)[0] ORDER BY 1');
  return pages.map((page) => page.map(Number));
};

export const pagesOf = async (db, relation) => Number(await db.value(`SELECT pg_relation_size('${relation}') / 8192`));

const restart = async (server) => {
  docker('start', server.name);
  await waitFor(() => connect(server).then((db) => db.close() ?? true, () => null), '다시 켜짐', 60_000);
  return connect(server);
};

const stopped = (server) => waitFor(() => docker('inspect', '-f', '{{.State.Running}}', server.name).trim() === 'false', '멈춤');

export const restartCleanly = async (server) => {
  docker('stop', '-t', '50', server.name);
  await stopped(server);
  return restart(server);
};

export const killAndRestart = async (server) => {
  docker('kill', '-s', 'KILL', server.name);
  await stopped(server);
  return restart(server);
};

export const lastPage = async (db) => (await pagesOf(db, 'orders')) - 1;

export const bufferState = async (db, page) => {
  const rows = await db.query(`
    SELECT isdirty FROM pg_buffercache
     WHERE relfilenode = pg_relation_filenode('orders') AND relforknumber = 0 AND relblocknumber = ${page}
       AND reldatabase = (SELECT oid FROM pg_database WHERE datname = current_database())`);
  if (!rows.length) return 'absent';
  return rows[0][0] === 't' ? 'dirty' : 'clean';
};

// 공유 버퍼를 거치지 않고 파일에서 그 페이지를 읽어 주문 번호의 글자를 찾는다.
export const inFile = async (db, page, id) =>
  (await db.value(`SELECT position('${orderNo(id)}'::bytea IN pg_read_binary_file(pg_relation_filepath('orders'), ${page}::bigint * 8192, 8192)) > 0`)) === 't';

export const readPage = (db, page) => db.query(`SELECT count(order_no) FROM orders WHERE ctid = '(${page},1)'`);

export const save = async (db, id) => {
  const from = await db.value('SELECT pg_current_wal_insert_lsn()');
  const [[page]] = await db.query(`
    INSERT INTO orders VALUES (${id}, 1, now(), now(), 1, 30000, 'paid', '${orderNo(id)}') RETURNING (ctid::text::point)[0]::int`);
  const flushed = await db.value('SELECT pg_current_wal_flush_lsn()');
  const records = await db.query(`
    SELECT resource_manager, record_type, end_lsn <= '${flushed}' FROM pg_get_wal_records_info('${from}', '${flushed}')`);
  return { page: Number(page), records: records.map(([manager, type, saved]) => ({ name: `${manager} ${type}`, saved: saved === 't' })) };
};

export const exists = async (db, id) => (await db.value(`SELECT count(*) FROM orders WHERE order_no = '${orderNo(id)}'`)) === '1';
