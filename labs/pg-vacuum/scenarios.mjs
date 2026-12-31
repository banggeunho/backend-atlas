// 오래된 시점이 vacuum을 막는 모습과, 치운 뒤의 파일 크기를 센다.
import { connect } from '../pg-common/pg.mjs';
import { load, updateAll, updateInChunks } from '../pg-row-versions/scenarios.mjs';

export const pages = async (db) => {
  const [row] = await db.query("SELECT pg_relation_size('stock') / 8192, pg_relation_size('stock_pkey') / 8192");
  return row.map(Number);
};
export const change = (db, from, to) => db.query(`
  UPDATE stock SET quantity = quantity + 1, updated_at = updated_at + interval '1 day'
   WHERE product_id > ${from} AND product_id <= ${to}`);

// 체크포인트가 쓰고 있는 페이지는 VACUUM이 락을 얻지 못해 건너뛰므로, 먼저 쓰기를 끝낸다.
// VACUUM (VERBOSE)가 알려 준 값 가운데 치운 행과 남은 죽은 행만 읽는다.
export const vacuum = async (db) => {
  await db.query('CHECKPOINT');
  const { code, notices } = await db.run('VACUUM (VERBOSE) stock');
  const found = notices.match(/tuples: (\d+) removed, \d+ remain, (\d+) are dead but not yet removable/);
  if (code !== '00000' || !found || notices.includes('tuples missed')) throw new Error(`VACUUM 결과를 읽지 못함: ${code} ${notices}`);
  const [removed, kept] = found.slice(1).map(Number);
  const cutoff = notices.match(/removable cutoff: (\d+)/)[1];
  return { removed, kept, cutoff };
};

export const HOLDERS = {
  '열지 않음': [],
  'READ COMMITTED로 조회': ['BEGIN', 'SELECT count(*) FROM stock'],
  '다른 행을 고침': ['BEGIN', 'UPDATE stock SET reserved = 1 WHERE product_id = 1000000'],
  'REPEATABLE READ로 조회': ['BEGIN ISOLATION LEVEL REPEATABLE READ', 'SELECT count(*) FROM stock'],
};
export const CURSOR = ['BEGIN', 'DECLARE c CURSOR FOR SELECT * FROM stock', 'FETCH 1 FROM c'];
export const OTHER_TABLE = ['BEGIN ISOLATION LEVEL REPEATABLE READ', 'SELECT 1 FROM product LIMIT 1'];

// A가 할 일을 하고 쉬는 동안 B가 30%를 고치고 VACUUM한다.
export const holding = async (server, b, statements) => {
  await load(server, b);
  const a = await connect(server);
  for (const sql of statements) await a.query(sql);
  await change(b, 0, 300_000);
  const [[state, xid, xmin]] = await b.query(`
    SELECT state, backend_xid, backend_xmin FROM pg_stat_activity WHERE pid = ${a.pid}`);
  return { a, state, xid, xmin, during: await vacuum(b), size: await pages(b) };
};

// 찾는 쿼리의 후보가 아닌데 오래된 번호를 가진 것들. 연결 자체를 돌려준다.
export const connectElsewhere = async (server, b) => {
  await b.query('CREATE DATABASE other');
  const a = await connect(server);
  await a.query('\\connect other');
  const pid = await a.value('SELECT pg_backend_pid()');
  await a.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await a.query('SELECT count(*) FROM pg_class');
  return { a, pid };
};
export const prepareTransaction = async (server) => {
  const a = await connect(server);
  for (const sql of ['BEGIN', 'UPDATE stock SET reserved = 1 WHERE product_id = 1000000', "PREPARE TRANSACTION 'left'"]) await a.query(sql);
  a.close();
};

export const finish = async (a, b) => {
  await a.query('COMMIT');
  a.close();
  return { after: await vacuum(b), size: await pages(b) };
};

export const deleteAndVacuum = async (server, b, where) => {
  await load(server, b);
  await b.query(`DELETE FROM stock WHERE ${where}`);
  await b.query('VACUUM stock');
  return pages(b);
};

// 시점을 먼저 고정한 트랜잭션이 REPACK (CONCURRENTLY) 뒤에 무엇을 보는지 확인한다(19부터).
export const repackUnderSnapshot = async (server, b) => {
  await load(server, b);
  const a = await connect(server);
  await a.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  await a.query('SELECT 1 FROM product LIMIT 1');
  const { code, message } = await b.run('REPACK (CONCURRENTLY) stock');
  const old = Number(await a.value('SELECT count(*) FROM stock'));
  await a.query('COMMIT');
  const fresh = Number(await a.value('SELECT count(*) FROM stock'));
  a.close();
  return { code, message, old, fresh, size: await pages(b) };
};

// 모든 행을 고치는 네 방법. 마지막은 오래된 시점이 남아 있을 때다.
const rewriteAll = {
  '문장 하나로': updateAll,
  '묶음마다 커밋': (b) => updateInChunks(b, { vacuum: false }),
  '묶음마다 커밋하고 VACUUM': (b) => updateInChunks(b, { vacuum: true }),
};
export const BATCHES = Object.keys(rewriteAll);
export const batch = async (server, b, way) => {
  await load(server, b);
  const [before] = await pages(b);
  await rewriteAll[way](b);
  return [before, (await pages(b))[0]];
};
export const batchUnderSnapshot = async (server, b) => {
  await load(server, b);
  const [before] = await pages(b);
  const a = await connect(server);
  for (const sql of HOLDERS['REPEATABLE READ로 조회']) await a.query(sql);
  await updateInChunks(b, { vacuum: true });
  await a.query('COMMIT');
  a.close();
  return [before, (await pages(b))[0]];
};
