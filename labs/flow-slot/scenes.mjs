// 읽는 이가 없는 슬롯을 두고 주문을 계속 넣으며 DB가 붙잡는 로그의 크기를 잰다. 상한이 없을 때와 둘 때를 견준다.
import { withSource } from '../flow-common/pg.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('data-flow/03-slot');
const STATUS = book.codeOf('슬롯이 붙잡은 로그 보기');
const LIMIT = '192MB';
const BATCH = 400_000;
const TABLE = 'CREATE TABLE orders (id bigint PRIMARY KEY, status text NOT NULL, amount int NOT NULL)';
const SLOT = "SELECT pg_create_logical_replication_slot('search_feed', 'test_decoding')";
const about = (bytes) => (Number(bytes) < 5 * 2 ** 20 ? '5MB보다 적음' : `약 ${Math.round(Number(bytes) / 2 ** 20 / 10) * 10}MB`);
const insert = (db, turn) => db.run(`INSERT INTO orders SELECT g, '접수', 100 FROM generate_series(${turn * BATCH + 1}, ${(turn + 1) * BATCH}) AS g; CHECKPOINT;`);
const folder = (db) => Number(db.one('SELECT sum(size) FROM pg_ls_waldir()')[0]);
const status = (db) => db.one(STATUS);

export const T1 = () => withSource(async (db) => {
  db.run(TABLE);
  db.run(SLOT);
  const rows = [];
  for (const turn of [0, 1, 2]) {
    insert(db, turn);
    const [, , held] = status(db);
    rows.push([`주문 ${((turn + 1) * BATCH / 10_000)}만 건을 넣은 뒤`, about(held)]);
  }
  // 읽은 자리는 다음 체크포인트의 기록까지 읽어야 앞으로 간다. 늘 켜져 있는 수집기라면 저절로 되는 일이다
  for (const id of [-1, -2, -3]) {
    db.run("SELECT count(*) FROM pg_logical_slot_get_changes('search_feed', NULL, NULL)");
    db.run(`INSERT INTO orders VALUES (${id}, '접수', 100); CHECKPOINT`);
  }
  rows.push(['수집기가 다시 읽은 뒤', about(status(db)[2])]);
  return rows;
}, { max_wal_size: '96MB', min_wal_size: '80MB' });

export const stopped = (limit) => withSource(async (db) => {
  db.run(TABLE);
  db.run(SLOT);
  db.run("INSERT INTO orders VALUES (0, '접수', 100)");
  for (const turn of [0, 1, 2, 3]) insert(db, turn);
  const size = folder(db);
  // 다시 읽을 수 있는지만 보면 되므로 앞의 몇 개만 읽는다
  const read = () => { try { db.run("SELECT data FROM pg_logical_slot_peek_changes('search_feed', NULL, 1) LIMIT 1"); return '이어서 읽음'; } catch (error) { return /no longer|invalidated|removed/.test(String(error.stderr)) ? '못 읽음, 처음부터 다시 복사' : String(error.stderr); } };
  return [about(size), read(), status(db)[3]];
}, { max_wal_size: '96MB', min_wal_size: '80MB', max_slot_wal_keep_size: limit });
export const T2 = async () => [['상한 없음 (기본)', ...(await stopped('-1')).slice(0, 2)], [`상한 ${LIMIT}`, ...(await stopped(LIMIT)).slice(0, 2)]];
export const defaults = () => withSource(async (db) => db.rows("SELECT name, boot_val FROM pg_settings WHERE name IN ('max_slot_wal_keep_size', 'idle_replication_slot_timeout') ORDER BY name"));
