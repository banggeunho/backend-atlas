// 고치지 않는 일의 양과, 다 못 할 때의 순서를 견준다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitUntil } from '../tx-common/session.mjs';

const book = openChapter('batch/09-load');
const CHANGED = book.codeOf('바뀐 상품만 고치기');
const ORDER = book.codeOf('오늘 할 상품 고르기');
const { nextPause } = await book.evaluate('쉬는 시간 정하기', {}, ['nextPause']);
const db = await session('batch');
const COUNT = 100_000;

const prepare = async () => {
  await db.rows(`DROP TABLE IF EXISTS products, incoming;
    CREATE TABLE products (id int PRIMARY KEY, name text, price int, stock int) WITH (autovacuum_enabled = false);
    INSERT INTO products SELECT n, 'product ' || n, 1000, 10 FROM generate_series(1, ${COUNT}) n;
    CREATE TABLE incoming (id int PRIMARY KEY, price int, stock int);
    INSERT INTO incoming SELECT n, CASE WHEN n % 50 = 0 THEN 900 ELSE 1000 END, CASE WHEN n % 100 = 1 THEN NULL ELSE 10 END FROM generate_series(1, ${COUNT}) n;`);
  await db.rows('VACUUM ANALYZE products');
  await db.rows('CHECKPOINT');
};
const lsn = async () => (await db.one('SELECT pg_current_wal_insert_lsn() AS at')).at;
const dead = async () => {
  await db.rows('SELECT pg_stat_force_next_flush()');
  return (await db.one(`SELECT n_dead_tup::int AS n FROM pg_stat_user_tables WHERE relname = 'products'`)).n;
};

const scenes = {
  async writes() {
    const rows = [];
    for (const sql of [CHANGED.slice(0, CHANGED.indexOf('\n  AND')), CHANGED]) {
      await prepare();
      const before = await lsn();
      const { count } = await db.run(sql);
      const bytes = Number((await db.one('SELECT pg_wal_lsn_diff($1, $2) AS n', [await lsn(), before])).n);
      const n = await waitUntil(dead, '죽은 행이 집계됨');
      rows.push({ count, dead: n, mib: bytes / 1024 ** 2 });
    }
    return rows;
  },
  // 1,000개 가운데 하루 400개만 할 수 있다. 901~1,000번이 많이 팔린다. 스무 날 뒤 가장 오래 묵은 날 수를 본다.
  async order() {
    const plans = { id: ORDER.replace(/ORDER BY[\s\S]*LIMIT/, 'ORDER BY id\nLIMIT'), sales: ORDER.replace(/ORDER BY[\s\S]*LIMIT/, 'ORDER BY sales DESC, id\nLIMIT'), capped: ORDER };
    const result = {};
    for (const [name, sql] of Object.entries(plans)) {
      await db.rows(`DROP TABLE IF EXISTS products; CREATE TABLE products (id int PRIMARY KEY, sales int, synced_on date);
        INSERT INTO products SELECT n, CASE WHEN n > 900 THEN 5000 ELSE n END, '2026-12-01'::date - n % 3 FROM generate_series(1, 1000) n`);
      const worst = { hot: 0, rest: 0 };
      for (let day = 2; day <= 21; day += 1) {
        const today = `2026-12-${String(day).padStart(2, '0')}`;
        const ids = (await db.rows(sql, [today, 400])).map((row) => row.id);
        await db.rows('UPDATE products SET synced_on = $1 WHERE id = ANY ($2)', [today, ids]);
        const age = await db.one('SELECT max($1::date - synced_on) FILTER (WHERE id > 900) AS hot, max($1::date - synced_on) FILTER (WHERE id <= 900) AS rest FROM products', [today]);
        if (day > 7) { worst.hot = Math.max(worst.hot, age.hot); worst.rest = Math.max(worst.rest, age.rest); }
      }
      result[name] = worst;
    }
    return result;
  },
  // 하루 300개로는 사흘을 지킬 수 없다. 그래도 오래된 것부터 하면 버려지는 상품은 없다. 한 번도 안 한 상품이 가장 먼저다.
  async shortage() {
    const byDate = ORDER.replace(/\n  CASE[\s\S]*?NULLS FIRST,/, '');
    const result = {};
    for (const [name, sql] of Object.entries({ bySales: byDate, oldest: ORDER })) {
      await db.rows(`DROP TABLE IF EXISTS products; CREATE TABLE products (id int PRIMARY KEY, sales int, synced_on date);
        INSERT INTO products SELECT n, n, CASE WHEN n = 1 THEN NULL ELSE '2026-12-01'::date - n % 3 END FROM generate_series(1, 1000) n`);
      result[name] = { first: (await db.rows(sql, ['2026-12-02', 300]))[0].id };
      for (let day = 2; day <= 21; day += 1) {
        const today = `2026-12-${String(day).padStart(2, '0')}`;
        const ids = (await db.rows(sql, [today, 300])).map((row) => row.id);
        await db.rows('UPDATE products SET synced_on = $1 WHERE id = ANY ($2)', [today, ids]);
      }
      result[name].worst = (await db.one(`SELECT max('2026-12-21'::date - synced_on) AS n FROM products`)).n;
    }
    return result;
  },
  async unknown() { return [nextPause(800, { replicaLagMs: null, activeQueries: 5 })]; },
  async pace() {
    const calm = { replicaLagMs: 100, activeQueries: 5 };
    const busy = { replicaLagMs: 6000, activeQueries: 5 };
    const walk = (states) => states.reduce((seen, state) => [...seen, nextPause(seen.at(-1), state)], [100]);
    return walk([busy, busy, busy, calm, calm, calm]);
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
