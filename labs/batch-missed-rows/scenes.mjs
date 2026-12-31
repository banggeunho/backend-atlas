// 바뀐 상품만 옮기는 배치가 빠뜨리는 것을 센다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const book = openChapter('batch/02-missed-rows');
const OVERLAP = book.codeOf('10분을 겹쳐 읽기');
const SAFE = book.codeOf('끝나지 않은 트랜잭션 앞까지만 읽기');
const MOVE = book.codeOf('더 새것일 때만 옮기기');
const TOUCH = book.codeOf('고칠 때마다 DB가 시각과 버전을 채우게 하기');
const ORPHANS = book.codeOf('검색용 표에만 남은 상품 찾기');
const BY_TIME = MOVE.replace('s.version < EXCLUDED.version', 's.updated_at < EXCLUDED.updated_at');
const readWith = (minutes) => OVERLAP.replace('10 minutes', `${minutes} minutes`);
const clock = (time) => `2026-12-28T${time}+09:00`;

const db = await session('batch');
const reset = () => db.rows(`DROP TABLE IF EXISTS products, search_products; DROP FUNCTION IF EXISTS touch;
  CREATE TABLE products (id int PRIMARY KEY, price int, updated_at timestamptz, deleted_at timestamptz, version int DEFAULT 1);
  INSERT INTO products SELECT n, 1000, '${clock('09:00')}' FROM generate_series(1, 102) n;
  CREATE TABLE search_products (LIKE products INCLUDING ALL);
  INSERT INTO search_products SELECT * FROM products`);
const store = (row, sql = MOVE) => db.rows(sql, [row.id, row.price, row.version, row.updated_at, row.deleted_at]);
const move = async (sql, last, how = MOVE) => {
  const found = await db.rows(sql, last ? [last] : []);
  for (const row of found) await store(row, how);
  return found;
};
const latest = (rows) => rows.at(-1).updated_at;
const stale = async () => (await db.one('SELECT count(*)::int AS n FROM products p JOIN search_products s USING (id) WHERE p.price <> s.price')).n;

const scenes = {
  // 1~100번은 10:00에 고쳐 10:07에 커밋한다. 101번은 10:05에 고쳐 바로 커밋하고 102번은 지운다.
  async width() {
    const results = [];
    for (const [name, sql] of [['none', readWith(0)], ['short', readWith(3)], ['long', OVERLAP], ['full', null]]) {
      await reset();
      const admin = await session('admin');
      await admin.rows('BEGIN');
      await admin.rows('UPDATE products SET price = 700, version = version + 1, updated_at = $1 WHERE id <= 100', [clock('10:00')]);
      await db.rows('UPDATE products SET price = 900, version = version + 1, updated_at = $1 WHERE id = 101', [clock('10:05')]);
      const last = latest(await move(readWith(0), clock('09:59')));
      await db.rows('DELETE FROM products WHERE id = 102');
      await admin.rows('COMMIT');
      await admin.end();
      const again = sql ? await move(sql, last) : await move('SELECT * FROM products');
      if (!sql) for (const { id } of await db.rows(ORPHANS)) await db.rows('DELETE FROM search_products WHERE id = $1', [id]);
      results.push({ name, stale: await stale(), orphans: (await db.rows(ORPHANS)).length, again: again.length });
    }
    return results;
  },
  // 시계가 3분 느린 서버가 바로 커밋해도, 그 사이에 더 늦은 시각을 읽었으면 빠진다.
  async slowClock() {
    await reset();
    await db.rows('UPDATE products SET price = 900, version = version + 1, updated_at = $1 WHERE id = 101', [clock('10:05')]);
    const last = latest(await move(readWith(0), clock('09:59')));
    await db.rows('UPDATE products SET price = 800, version = version + 1, updated_at = $1 WHERE id = 1', [clock('10:03')]);
    await move(readWith(0), last);
    return stale();
  },
  // 실제 now()와 실제 트랜잭션으로, 끝나지 않은 트랜잭션 앞까지만 읽는다.
  async safeUntil() {
    await reset();
    await db.rows(TOUCH);
    const admin = await session('admin');
    await admin.rows('BEGIN');
    await admin.rows('UPDATE products SET price = 700 WHERE id = 1');
    await db.rows('UPDATE products SET price = 900 WHERE id = 101');
    const read = async (from) => {
      const { safe_until: until } = await db.one(SAFE);
      const rows = await db.rows('SELECT id FROM products WHERE updated_at >= $1 AND updated_at < $2 ORDER BY id', [from, until]);
      return { until, ids: rows.map((row) => row.id) };
    };
    const first = await read(clock('09:30'));
    await admin.rows('COMMIT');
    const second = await read(first.until);
    await admin.end();
    return { first: first.ids, second: second.ids };
  },
  // 같은 상품을 짧은 수정이 먼저, 먼저 시작한 긴 트랜잭션이 나중에 고친다.
  async sameRow() {
    const run = async (fill, how) => {
      await reset();
      await db.rows(TOUCH.replace('clock_timestamp()', fill));
      const [long, short] = [await session('long'), await session('short')];
      await long.rows('BEGIN');
      await long.rows('SELECT now()');
      await short.rows('BEGIN');
      await short.rows('UPDATE products SET price = 900 WHERE id = 1');
      const waiting = long.rows('UPDATE products SET price = 800 WHERE id = 1');
      await waitBlocked(db, long.pid);
      await short.rows('COMMIT');
      await waiting;
      const last = latest(await move(readWith(0), clock('09:59'), how));
      await long.rows('COMMIT');
      await move(OVERLAP, last, how);
      await Promise.all([long.end(), short.end()]);
      return (await db.one('SELECT price FROM search_products WHERE id = 1')).price;
    };
    return [await run('now()', BY_TIME), await run('clock_timestamp()', BY_TIME), await run('now()', MOVE)];
  },
  // 지웠다는 표시를 옮긴 뒤에 늦게 온 옛 가격은 상품을 되살리지 못한다.
  async lateOld() {
    await reset();
    await db.rows(TOUCH);
    const old = await db.one('SELECT * FROM products WHERE id = 1');
    await db.rows('UPDATE products SET deleted_at = now() WHERE id = 1');
    await move(OVERLAP, clock('09:59'));
    await store(old);
    return { deleted: (await db.one('SELECT deleted_at IS NOT NULL AS yes FROM search_products WHERE id = 1')).yes, orphans: (await db.rows(ORPHANS)).length };
  },
  // 수정 시각을 빼먹은 수정과 지웠다는 표시도 트리거가 있으면 증분 처리에 걸린다.
  async touched() {
    const run = async (trigger) => {
      await reset();
      if (trigger) await db.rows(TOUCH);
      await db.rows('UPDATE products SET price = 500 WHERE id = 1');
      await db.rows('UPDATE products SET deleted_at = now() WHERE id = 2');
      return (await db.rows('SELECT id FROM products WHERE updated_at > $1 ORDER BY id', [clock('09:59')])).map((row) => row.id);
    };
    return { without: await run(false), with: await run(true), orphans: (await db.rows(ORPHANS)).map((row) => row.id) };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
