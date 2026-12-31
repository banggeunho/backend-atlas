// 테이블 락의 줄을 재현한다. ALTER TABLE이 기다리는 것을 확인한 뒤에 새 조회를 보내므로 순서가 늘 같다.
import { waitFor } from '../pg-common/pg.mjs';

export const REPORT = "SELECT count(*) FROM orders WHERE status = 'paid'";
export const ALTER = 'ALTER TABLE orders ADD COLUMN gift_message text';
export const READ = 'SELECT total_amount FROM orders WHERE id = 10';
export const UNDO = 'ALTER TABLE orders DROP COLUMN IF EXISTS gift_message';

export const activity = async (watch, session) => {
  const [[state, type, event, blockers]] = await watch.query(`SELECT state, coalesce(wait_event_type, ''), coalesce(wait_event, ''), pg_blocking_pids(pid)
    FROM pg_stat_activity WHERE pid = ${session.pid}`);
  return { state, type, event, blockers: blockers.replace(/[{}]/g, '').split(',').filter(Boolean) };
};

export const waiting = (watch, session) => waitFor(async () => {
  const now = await activity(watch, session);
  return now.type === 'Lock' && now;
}, '락을 기다리는 상태');

export const hasColumn = async (watch) =>
  Number(await watch.value("SELECT count(*) FROM pg_attribute WHERE attrelid = 'orders'::regclass AND attname = 'gift_message' AND NOT attisdropped"));

// 통계 조회가 끝났지만 트랜잭션은 열려 있다 → ALTER가 기다린다 → 새 조회 다섯이 온다.
export const queue = async ({ report, ddl, readers, watch }, { timeout = '0' } = {}) => {
  await report.query('BEGIN');
  await report.query(REPORT);
  const reportState = await activity(watch, report);
  await ddl.query(`SET lock_timeout = '${timeout}'`);
  const altering = ddl.run(ALTER);
  const alter = await waiting(watch, ddl);
  const reading = readers.map((reader) => reader.run(READ));
  const reads = await Promise.all(readers.map((reader) => waiting(watch, reader)));
  const own = (await report.run(READ)).code;
  if (timeout === '0') {
    await report.query('COMMIT');
    const codes = { alter: (await altering).code, reads: (await Promise.all(reading)).map(({ code }) => code) };
    return { reportState, alter, reads, own, codes, column: await hasColumn(watch) };
  }
  const codes = { alter: (await altering).code, reads: (await Promise.all(reading)).map(({ code }) => code) };
  const stillOpen = (await activity(watch, report)).state;
  await report.query('COMMIT');
  return { reportState, alter, reads, own, codes, stillOpen, column: await hasColumn(watch) };
};

// 문장이 얻는 테이블 락을 pg_locks에서 읽고, 그 락을 쥔 동안 조회와 저장이 지나가는지 본다.
export const lockOf = async ({ ddl, readers: [reader], watch }, sql, table = 'orders') => {
  await ddl.query('BEGIN');
  await ddl.query(sql);
  const modes = (await watch.query(`SELECT mode FROM pg_locks WHERE pid = ${ddl.pid} AND locktype = 'relation' AND relation = '${table}'::regclass ORDER BY mode`)).map(([mode]) => mode);
  await reader.query("SET lock_timeout = '200ms'");
  const read = (await reader.run(`SELECT count(*) FROM ${table} WHERE id = 10`)).code;
  await reader.query('BEGIN');
  const write = (await reader.run(`UPDATE ${table} SET id = id WHERE id = 20`)).code;
  await reader.query('ROLLBACK');
  await reader.query('RESET lock_timeout');
  await ddl.query('ROLLBACK');
  return { modes, read, write };
};

// 테이블을 다시 쓰면 파일이 바뀐다.
export const rewrites = async ({ ddl }, sql) => {
  const file = () => ddl.value("SELECT pg_relation_filenode('orders')");
  await ddl.query('BEGIN');
  const before = await file();
  await ddl.query(sql);
  const after = await file();
  await ddl.query('ROLLBACK');
  return before !== after;
};
