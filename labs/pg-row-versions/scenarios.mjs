// 재고 100만 행을 고칠 때 테이블과 인덱스의 페이지가 어떻게 달라지는지 센다.
import { runFile } from '../pg-common/pg.mjs';

export const load = async (server, db, { fillfactor = 100, updatedIndex = false } = {}) => {
  await db.query('DROP TABLE IF EXISTS stock');
  runFile(server, 'schema.sql', { tables: 'stock' });
  await db.query(`ALTER TABLE stock SET (fillfactor = ${fillfactor})`);
  runFile(server, 'load.sql', { tables: 'stock' });
  if (updatedIndex) await db.query('CREATE INDEX stock_updated_at ON stock (updated_at)');
  await db.query('VACUUM (FREEZE, ANALYZE) stock');
};

export const sizes = async (db) => {
  await db.query('SELECT pg_stat_force_next_flush()');
  const [row] = await db.query(`
    SELECT pg_relation_size('stock') / 8192, pg_relation_size('stock_pkey') / 8192,
           coalesce(pg_relation_size(to_regclass('stock_updated_at')) / 8192, 0),
           n_tup_upd, n_tup_hot_upd, n_tup_newpage_upd, n_dead_tup
      FROM pg_stat_user_tables WHERE relname = 'stock'`);
  const [table, pkey, updated, updates, hot, newpage, dead] = row.map(Number);
  return { table, pkey, updated, updates, hot, newpage, dead };
};

// 주문이 들어올 때처럼 한 행을 고치고 커밋하기를 되풀이한다. 고칠 상품은 식으로 흩는다.
export const prepareOrders = (db) => db.query(`
  CREATE PROCEDURE sell(times integer) LANGUAGE plpgsql AS $$
  BEGIN
    FOR i IN 1..times LOOP
      UPDATE stock SET quantity = quantity + 1, updated_at = updated_at + interval '1 second'
       WHERE product_id = 1 + (hashint8extended(i, 77) & 9223372036854775807) % 1000000;
      COMMIT;
    END LOOP;
  END $$`);

const CHANGE = "UPDATE stock SET safety = safety + 1, updated_at = updated_at + interval '1 day'";
export const updateAll = (db) => db.query(CHANGE);
// 체크포인트가 쓰고 있는 페이지는 VACUUM이 건너뛸 수 있어, 먼저 쓰기를 끝낸다.
export const vacuumStock = async (db) => {
  await db.query('CHECKPOINT');
  await db.query('VACUUM stock');
};

export const updateInChunks = async (db, { vacuum }) => {
  for (let from = 0; from < 1_000_000; from += 100_000) {
    await db.query(`${CHANGE} WHERE product_id > ${from} AND product_id <= ${from + 100_000}`);
    if (vacuum) await vacuumStock(db);
  }
};

// 같은 열 묶음이지만 묶음마다 모든 페이지를 다시 찾아간다.
export const updateInScatteredChunks = async (db) => {
  for (let rest = 0; rest < 10; rest += 1) await db.query(`${CHANGE} WHERE product_id % 10 = ${rest}`);
};

// 한 페이지에 다섯 행만 두고 줄 포인터와 인덱스 항목을 직접 본다.
const NAMES = ['빈 자리', '행', '넘김', '죽음'];
export const page = async (db, table) => (await db.query(`
  SELECT lp, lp_flags, lp_off FROM heap_page_items(get_raw_page('${table}', 0)) ORDER BY lp`))
  .map(([lp, flags, offset]) => (flags === '2' ? `${lp}→${offset}` : `${lp} ${NAMES[flags]}`));
export const entries = async (db, index) => (await db.query(`
  SELECT ctid FROM bt_page_items('${index}', 1) ORDER BY itemoffset`)).map(([ctid]) => Number(ctid.match(/,(\d+)/)[1]));
export const small = async (db, table, indexed) => {
  await db.query(`CREATE TABLE ${table} (LIKE stock INCLUDING ALL)`);
  await db.query(`INSERT INTO ${table} SELECT * FROM (SELECT n, timestamptz '2026-01-01', 1, 10, 0, 0 FROM generate_series(1, 5) AS n) AS r`);
  if (indexed) await db.query(`CREATE INDEX ${table}_updated ON ${table} (updated_at)`);
};

// 컬럼이 인덱스에 쓰인 방식마다, 값을 바꿀 때와 같은 값을 다시 쓸 때 HOT가 되는지 본다.
export const INDEXED_AS = {
  '인덱스에 없음': null,
  '인덱스의 키': '(safety)',
  'INCLUDE에 있음': '(product_id) INCLUDE (safety)',
  '부분 인덱스의 조건': '(product_id) WHERE safety > 5',
  BRIN: 'USING brin (safety)',
};
export const isHot = async (db, index, value) => {
  await db.query('DROP TABLE IF EXISTS kind');
  await db.query('CREATE TABLE kind (LIKE stock INCLUDING ALL)');
  if (index) await db.query(`CREATE INDEX ON kind ${index}`);
  await db.query("INSERT INTO kind VALUES (1, now(), 1, 10, 0, 0)");
  await db.query(`UPDATE kind SET safety = ${value}`);
  await db.query('SELECT pg_stat_force_next_flush()');
  return (await db.value("SELECT n_tup_hot_upd FROM pg_stat_user_tables WHERE relname = 'kind'")) === '1';
};
