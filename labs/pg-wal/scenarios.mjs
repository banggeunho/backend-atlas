// 가격 배치가 남기는 WAL의 양과, 강제 종료 뒤에 남는 커밋을 센다.
import { execFileSync, spawn } from 'node:child_process';
import { connect, runFile, waitFor } from '../pg-common/pg.mjs';

const LSN = 'pg_current_wal_insert_lsn()';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });

// 조건마다 같은 테이블에서 시작한다. 지운 테이블의 파일은 체크포인트에서 사라진다.
export const loadProduct = async (server, db) => {
  await db.query('DROP TABLE IF EXISTS product');
  await db.query('CHECKPOINT');
  runFile(server, 'schema.sql', { tables: 'product' });
  runFile(server, 'load.sql', { tables: 'product' });
  await db.query('VACUUM (FREEZE, ANALYZE) product');
  await db.query('CHECKPOINT');
};

// 공급사 하나의 상품은 100개마다 하나꼴로 흩어져 있다.
export const supplier = (k) => `generate_series(${k || 100}, 1000000, 100)`;
export const NEIGHBORS = 'generate_series(500001, 510000)';
// 파일에 적힌 상품 번호로 하나씩 찾아 고친다. 기본 키 인덱스를 쓰므로 고칠 행이 있는 페이지만 읽는다.
export const reprice = (db, ids) => db.query(`DO $$ DECLARE n bigint; BEGIN
  FOR n IN SELECT ${ids} LOOP UPDATE product SET price = price + 100 WHERE id = n; END LOOP; END $$`);
// 고치지 않거나 한 행만 고치지만 테이블 전체를 훑는 문장.
export const SCAN_ONLY = 'SELECT sum(price) FROM product';
export const ONE_BY_NAME = "UPDATE product SET price = price + 100 WHERE name = (SELECT name FROM product WHERE id = 1)";

export const checkpoints = async (db) => Number(await db.value('SELECT num_timed + num_requested FROM pg_stat_checkpointer'));

export const measure = async (db, work) => {
  const from = await db.value(`SELECT ${LSN}`);
  await work();
  const to = await db.value(`SELECT ${LSN}`);
  // 기록 하나에 여러 페이지가 들 수 있어 기록이 아니라 페이지를 센다.
  const [[bytes, images, imageBytes]] = await db.query(`
    SELECT pg_wal_lsn_diff('${to}', '${from}'), count(*), coalesce(sum(block_fpi_length), 0)
      FROM pg_get_wal_block_info('${from}', '${to}') WHERE block_fpi_length > 0`);
  return { from, to, bytes: Number(bytes), images: Number(images), imageBytes: Number(imageBytes) };
};

// 전체 페이지 기록을 테이블과 기본 키 인덱스로 나눈다.
export const imagesByRelation = async (db, { from, to }) => {
  const rows = await db.query(`
    SELECT CASE relfilenode WHEN pg_relation_filenode('product') THEN 'table'
                            WHEN pg_relation_filenode('product_pkey') THEN 'index' ELSE 'other' END, count(*), sum(block_fpi_length)
      FROM pg_get_wal_block_info('${from}', '${to}') WHERE block_fpi_length > 0 GROUP BY 1`);
  return Object.fromEntries(rows.map(([name, pages, bytes]) => [name, { pages: Number(pages), bytes: Number(bytes) }]));
};

// 전체 페이지를 남기게 한 기록의 종류.
export const imagesByRecord = async (db, { from, to }) => {
  const rows = await db.query(`
    SELECT resource_manager || '/' || record_type, count(*), sum(fpi_length)
      FROM pg_get_wal_records_info('${from}', '${to}') WHERE fpi_length > 0 GROUP BY 1 ORDER BY 3 DESC`);
  return Object.fromEntries(rows.map(([name, pages, bytes]) => [name, { pages: Number(pages), bytes: Number(bytes) }]));
};

// 앞선 배치가 한 번 고친 테이블에서 시작한다. 조건마다 문장과 순서가 같고 체크포인트의 위치만 다르다.
export const afterFirstBatch = async (server, db, work, { checkpointJustBefore = true, priceIndex = false } = {}) => {
  await loadProduct(server, db);
  if (priceIndex) await db.query('CREATE INDEX ON product (price)');
  await reprice(db, supplier(0));
  if (checkpointJustBefore) await db.query('CHECKPOINT');
  const wal = await measure(db, work);
  return { ...wal, byRelation: await imagesByRelation(db, wal), byRecord: await imagesByRecord(db, wal) };
};
export const oneSupplier = (server, db, { ids = supplier(1), ...options } = {}) =>
  afterFirstBatch(server, db, () => reprice(db, ids), options);

export const hotUpdates = async (db) => {
  await db.query('SELECT pg_stat_force_next_flush()');
  const [[all, hot]] = await db.query("SELECT n_tup_upd, n_tup_hot_upd FROM pg_stat_user_tables WHERE relname = 'product'");
  return { all: Number(all), hot: Number(hot) };
};

export const rowBytes = async (db, ids) => Number(await db.value(`SELECT sum(pg_column_size(p)) FROM product p WHERE id IN (SELECT ${ids})`));

export const rowsPerPage = (db) => db.value("SELECT count(*) FROM product WHERE id BETWEEN 2000 AND 2300 GROUP BY (ctid::text::point)[0] ORDER BY 1 DESC LIMIT 1").then(Number);

// 지금 멈추면 다시 적용할 WAL.
const replayNow = (db) => db.value(`SELECT pg_wal_lsn_diff(${LSN}, redo_lsn) FROM pg_control_checkpoint()`).then(Number);

// 공급사 열 곳을 차례로 반영한다. every곳마다 그 앞에서 체크포인트를 하고 끝날 때까지 기다린다.
export const tenSuppliers = async (server, db, every) => {
  await loadProduct(server, db);
  const before = await checkpoints(db);
  const from = await db.value(`SELECT ${LSN}`);
  const images = [];
  const replays = [];
  for (let k = 0; k < 10; k += 1) {
    if (k > 0 && k % every === 0) await db.query('CHECKPOINT');
    images.push((await measure(db, () => reprice(db, supplier(k)))).imageBytes);
    replays.push(await replayNow(db));
  }
  const total = Number(await db.value(`SELECT pg_wal_lsn_diff(${LSN}, '${from}')`));
  return { total, images, replays, worst: Math.max(...replays), checkpoints: await checkpoints(db) - before };
};

// 원고의 30분과 10분을 30초와 10초로 줄여, 시간으로 시작한 체크포인트 사이에서 다시 적용할 양을 1초마다 본다.
// 서버를 시작할 때 준 값은 ALTER SYSTEM보다 우선하므로 TIMED_SETTINGS로 띄운 서버를 받는다.
export const timedCheckpoints = async (server, db, seconds = 100) => {
  await loadProduct(server, db);
  const before = await checkpoints(db);
  const replays = [];
  for (let second = 0; second < seconds; second += 1) {
    if (second % 10 === 0) await reprice(db, supplier(second / 10));
    replays.push(await replayNow(db));
    await db.query('SELECT pg_sleep(1)');
  }
  return { replays, checkpoints: await checkpoints(db) - before };
};

// 같은 페이지의 세 행을 차례로 고친다. 체크포인트는 첫째와 둘째 사이에 있다.
export const threeRowsOnePage = async (server, db) => {
  await db.query('DROP TABLE IF EXISTS stock');
  runFile(server, 'schema.sql', { tables: 'stock' });
  await db.query('ALTER TABLE stock SET (fillfactor = 90)');
  runFile(server, 'load.sql', { tables: 'stock', product_rows: 100_000 });
  await db.query('VACUUM (FREEZE, ANALYZE) stock');
  const sell = (id) => () => db.query(`UPDATE stock SET quantity = quantity + 1 WHERE product_id = ${id}`);
  await sell(50_000)();
  await db.query('CHECKPOINT');
  const first = await measure(db, sell(50_001));
  const next = await measure(db, sell(50_002));
  const pages = await db.query('SELECT DISTINCT (ctid::text::point)[0] FROM stock WHERE product_id BETWEEN 50000 AND 50002');
  return { first, next, pages: pages.length };
};

export const compressed = async (server, db, method) => {
  await db.query(`SET wal_compression = ${method}`);
  const wal = await oneSupplier(server, db);
  await db.query('RESET wal_compression');
  return wal;
};

const restart = async (server) => {
  docker('start', server.name);
  await waitFor(() => connect(server).then((db) => db, () => null), '다시 켜짐', 60_000);
  return connect(server);
};

// 한 연결이 1번부터 한 건씩 커밋한다. 돌려준 함수는 성공 응답을 받은 마지막 번호를 알려 준다.
const saveOneByOne = (server, mode) => {
  const child = spawn('docker', ['exec', '-i', server.name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XqAt'], { stdio: ['pipe', 'pipe', 'ignore'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output = (output + chunk).slice(-100); });
  // 서버를 강제 종료하면 아직 보내지 못한 문장에서 쓰기 오류가 난다.
  child.stdin.on('error', () => {});
  const inserts = Array.from({ length: 200_000 }, (_, i) => `INSERT INTO ack VALUES (${i + 1}) RETURNING n;`);
  child.stdin.end([`SET synchronous_commit = ${mode};`, ...inserts].join('\n'));
  return () => Number(output.split('\n').at(-2) ?? 0);
};

// 저장하는 동안 컨테이너를 강제 종료하고, 성공 응답을 받은 번호와 남은 번호를 견준다.
export const killWhileSaving = async (server, mode, enough) => {
  const setup = await connect(server);
  await setup.query('DROP TABLE IF EXISTS ack');
  await setup.query('CREATE TABLE ack (n bigint PRIMARY KEY)');
  setup.close();
  const lastAnswered = saveOneByOne(server, mode);
  await waitFor(() => lastAnswered() >= enough, `${enough}건 저장`, 60_000);
  docker('kill', '-s', 'KILL', server.name);
  await waitFor(() => docker('inspect', '-f', '{{.State.Running}}', server.name).trim() === 'false', '멈춤');
  const answered = lastAnswered();
  const db = await restart(server);
  const [[count, last]] = await db.query('SELECT count(*), coalesce(max(n), 0) FROM ack');
  return { db, answered, count: Number(count), last: Number(last), lost: Math.max(0, answered - Number(last)) };
};
