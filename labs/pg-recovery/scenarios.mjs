// 백업 → 주문 → 잘못된 삭제 → 주문 순서로 사건을 만들고, 되살린 서버에 무엇이 남았는지 센다.
import { connect, runFile, waitFor } from '../pg-common/pg.mjs';
import { code } from './chapter.mjs';
import { ARCHIVE, asPostgres, closeWalFile, HOME, PORTS, psqlFile, takeBackup } from './restore.mjs';

// 어제 주문 3만 건 가운데 1,000건만 백업 전에 들어왔다.
const IN_BACKUP = 21_000;
export const YESTERDAY = [20_001, 50_000];
const AFTER_BACKUP = [IN_BACKUP + 1, 50_000];
export const TODAY = [50_001, 52_000];

// 서버의 시간대는 UTC이므로 한국 시간임을 적는다.
const YESTERDAY_ONLY = "created_at >= '2026-12-26 00:00+09' AND created_at < '2026-12-27 00:00+09'";

const addOrders = async (db, [from, to], at) => {
  await db.query('BEGIN');
  await db.query(`INSERT INTO orders SELECT i, 1, '${at}', '${at}', 1, 1000, 'paid', 'NEW-' || i FROM generate_series(${from}, ${to}) AS i`);
  await db.query(`INSERT INTO order_item SELECT 1000000 + i, i, 1, 1, 1000 FROM generate_series(${from}, ${to}) AS i`);
  const xid = await db.value('SELECT pg_current_xact_id()');
  await db.query('COMMIT');
  return xid;
};

// 주문 항목과 주문을 차례로 지운다. separately면 스크립트가 문장마다 커밋한 것과 같다. 커밋한 순서대로 번호를 돌려준다.
const cleanUp = async (db, separately) => {
  const deletes = [`DELETE FROM order_item WHERE order_id IN (SELECT id FROM orders WHERE ${YESTERDAY_ONLY})`, `DELETE FROM orders WHERE ${YESTERDAY_ONLY}`];
  const xids = [];
  for (const statements of separately ? deletes.map((sql) => [sql]) : [deletes]) {
    await db.query('BEGIN');
    for (const sql of statements) await db.query(sql);
    xids.push(await db.value('SELECT pg_current_xact_id()'));
    await db.query('COMMIT');
  }
  return xids;
};

// 외래 키가 있으면 항목을 먼저 지워야 한다.
export const build = async (server, db, { separately = false } = {}) => {
  for (const file of ['schema.sql', 'load.sql']) runFile(server, file, { tables: 'orders,order_item', order_rows: IN_BACKUP });
  await db.query(`UPDATE orders SET created_at = CASE WHEN id < ${YESTERDAY[0]} THEN timestamptz '2026-12-01 00:00+09' ELSE '2026-12-26 01:00+09' END`);
  await db.query('ALTER TABLE order_item ADD CONSTRAINT order_item_order_fk FOREIGN KEY (order_id) REFERENCES orders (id)');
  await db.query('CREATE INDEX ON order_item (order_id)');
  await closeWalFile(server, db);
  takeBackup(server);
  const inBackup = await count(db);
  const lastGood = await addOrders(db, AFTER_BACKUP, '2026-12-26 12:00+09');
  const savedAt = Date.now();
  await db.query("SELECT pg_create_restore_point('before_cleanup')");
  const files = { yesterday: await closeWalFile(server, db) };
  const xids = await cleanUp(db, separately);
  files.cleanup = await closeWalFile(server, db);
  await addOrders(db, TODAY, '2026-12-27 08:00+09');
  files.today = await closeWalFile(server, db);
  return { xids, lastGood, savedAt, files, inBackup };
};

export const justBefore = (xid) => code('복구 서버의 설정').replace(/(recovery_target_xid = )'\d+'/, `$1'${xid}'`);

// 삭제가 든 파일이 없을 때의 새 목표. 마지막 정상 커밋까지 포함한다.
export const upTo = (xid) => justBefore(xid).replace('recovery_target_inclusive = off', 'recovery_target_inclusive = on');

export const count = async (db) => {
  const [row] = await db.query(`
    SELECT count(*) FILTER (WHERE ${YESTERDAY_ONLY}), count(*) FILTER (WHERE created_at >= '2026-12-27 00:00+09'), count(*) FROM orders`);
  const [yesterday, today, all] = row.map(Number);
  const items = Number(await db.value(`SELECT count(DISTINCT order_id) FROM order_item WHERE order_id IN (SELECT id FROM orders WHERE ${YESTERDAY_ONLY})`));
  return { yesterday, today, all, items };
};

// 상담원이 아침에 다시 등록한 주문 둘. 하나는 id가, 하나는 주문 번호만 지운 주문과 같다.
export const REGISTERED = [{ id: YESTERDAY[0], no: 'AGAIN', item: 3_000_000 }, { id: 60_000, no: 'NEW-30000', item: 3_000_001 }];
export const CLASHING = [YESTERDAY[0], 30_000];
export const registerAgain = async (db) => {
  for (const { id, no, item } of REGISTERED) {
    await db.query(`INSERT INTO orders VALUES (${id}, 1, '2026-12-26 12:00+09', now(), 1, 1000, 'paid', '${no}')`);
    await db.query(`INSERT INTO order_item VALUES (${item}, ${id}, 1, 1, 1000)`);
  }
};

// 원고의 조각 셋을 그대로 실행한다. 복구 서버는 멈춘 채 읽기만 받는다.
export const copyLost = (server) => {
  psqlFile(server, PORTS.restored, code('복구 서버에서 파일로 뽑기'));
  psqlFile(server, PORTS.primary, code('운영 서버의 다른 테이블에 넣기'));
};
const insertSteps = code('겹치지 않는 주문만 넣기').split(';').map((q) => q.trim()).filter(Boolean);
export const insertLost = async (db) => {
  for (const sql of insertSteps) await db.query(sql);
};
export const bringBack = async (server, db) => {
  copyLost(server);
  await insertLost(db);
};

// 충돌 목록을 만든 뒤, 넣기 전에 상담원이 같은 주문 번호를 등록한다. 결과를 보고 모두 되돌린다.
export const registerDuringInsert = async (server, db) => {
  const [begin, findClash, insertOrders] = insertSteps;
  const other = await connect(server);
  await db.query(begin);
  await db.query(findClash);
  await other.query("INSERT INTO orders VALUES (60001, 1, now(), now(), 1, 1000, 'paid', 'NEW-40000')");
  const { code: result } = await db.run(insertOrders);
  const copies = result === '00000' ? Number(await db.value("SELECT count(*) FROM orders WHERE order_no = 'NEW-40000'")) : null;
  await db.query('ROLLBACK');
  await other.query('DELETE FROM orders WHERE id = 60001');
  other.close();
  return { result, copies };
};

// 보관소에 쓸 수 없게 해 보관 명령을 실패시킨다. 그동안에도 저장은 된다.
export const breakArchiving = async (server, db) => {
  await db.query("SELECT pg_stat_reset_shared('archiver')");
  asPostgres(server, `chmod 500 ${ARCHIVE}`);
  for (let i = 0; i < 3; i += 1) {
    await db.query("SELECT pg_logical_emit_message(false, 'lab', 'x')");
    await db.query('SELECT pg_switch_wal()');
  }
  const stat = () => db.query('SELECT archived_count, failed_count, last_failed_wal FROM pg_stat_archiver');
  await waitFor(async () => Number((await stat())[0][1]) > 0, '보관 실패', 60_000);
  const [[, failed, wal]] = await stat();
  const waiting = Number(asPostgres(server, 'ls "$PGDATA/pg_wal/archive_status" | grep -c ready'));
  asPostgres(server, `chmod 700 ${ARCHIVE}`);
  await waitFor(async () => Number((await stat())[0][0]) >= 3, '밀린 파일 보관', 60_000);
  return { failed: Number(failed), wal, waiting };
};
