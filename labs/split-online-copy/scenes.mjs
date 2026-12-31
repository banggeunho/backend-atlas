// 옛 DB에서 새 DB로 옮기는 동안의 어긋남을 본다. 컨테이너 안에서 쓴다.
import { report, sleep, waitUntil } from '../tx-common/session.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { makePair } from '../split-common/pair.mjs';

const [scene] = process.argv.slice(2);
const TABLE = 'CREATE TABLE orders (id int PRIMARY KEY, amount int NOT NULL)';
const book = openChapter('data-split/09-online-copy');
const { old, fresh, open, follow, copied, caughtUp } = await makePair();
const amount = async (db, id = 1) => (await db.one('SELECT amount FROM orders WHERE id = $1', [id]))?.amount ?? null;
const all = (db) => db.rows('SELECT * FROM orders ORDER BY id');

const scenes = {
  // 애플리케이션이 두 DB에 차례로 쓴다
  dual: async () => {
    for (const db of [old, fresh]) { await db.rows(TABLE); await db.rows('INSERT INTO orders VALUES (1, 100)'); }
    const reset = async () => { for (const db of [old, fresh]) { await db.rows('DELETE FROM orders WHERE id > 1'); await db.rows('UPDATE orders SET amount = 100'); } };
    const set = (db, value) => db.rows('UPDATE orders SET amount = $1 WHERE id = 1', [value]);
    const seen = {};
    // 새 DB가 잠깐 답하지 않는다
    await set(old, 300);
    const busy = await fresh.run(`SELECT set_config('statement_timeout', '20', false)`).then(() => fresh.run(`UPDATE orders SET amount = 300 WHERE id = 1 AND pg_sleep(1) IS NOT NULL`));
    await fresh.rows('RESET statement_timeout');
    seen.failed = { code: busy.code, old: await amount(old), fresh: await amount(fresh) };
    await reset();
    // 옛 DB에 쓴 뒤 서버가 꺼진다
    await old.rows('INSERT INTO orders VALUES (2, 700)');
    seen.stopped = { old: await amount(old, 2), fresh: await amount(fresh, 2) };
    await reset();
    // 두 요청이 두 DB에 서로 다른 순서로 닿는다
    await set(old, 300); await set(old, 500);
    await set(fresh, 500); await set(fresh, 300);
    seen.crossed = { old: await amount(old), fresh: await amount(fresh) };
    return seen;
  },
  // 논리 복제: 복사하는 동안에도 계속 고친다
  follow: async () => {
    await old.rows(TABLE); await fresh.rows(TABLE);
    await old.rows('INSERT INTO orders SELECT i, 100 FROM generate_series(1, 200000) i');
    await old.rows('CREATE PUBLICATION moving FOR TABLE orders');
    const writer = await open('old_db', 'writer');
    let [writing, writes] = [true, 0];
    const work = (async () => {
      for (let i = 0; writing; i += 1) {
        await writer.rows('UPDATE orders SET amount = amount + 1 WHERE id = $1', [1 + (i * 7919) % 200000]);
        await writer.rows('INSERT INTO orders VALUES ($1, 1)', [300000 + i]);
        await writer.rows('DELETE FROM orders WHERE id = $1', [200000 - i]);
        writes += 3;
      }
    })();
    await sleep(50);
    const before = writes;
    await follow(old, fresh, { name: 'moving', publication: 'moving' });
    await copied(fresh);
    const during = writes - before;
    writing = false;
    await work;
    await caughtUp(old, 'moving');
    const [a, b] = [await all(old), await all(fresh)];
    await writer.end();
    return { during, rows: a.length, same: JSON.stringify(a) === JSON.stringify(b) };
  },
  // 논리 복제가 옮기지 않는 것
  limits: async () => {
    const seen = {};
    for (const db of [old, fresh]) {
      await db.rows(TABLE);
      await db.rows('CREATE SEQUENCE order_no');
      await db.rows('CREATE TABLE memo (body text)');
    }
    await old.rows('INSERT INTO memo VALUES (\'a\')');
    seen.noKey = (await old.rows(book.codeOf('기본 키가 없는 테이블 찾기'))).map(({ relname }) => relname);
    seen.memoBefore = (await old.run(`UPDATE memo SET body = 'b'`)).ok;
    await old.rows('CREATE PUBLICATION moving FOR ALL TABLES, ALL SEQUENCES');
    seen.memoAfter = (await old.run(`UPDATE memo SET body = 'c'`)).code;
    seen.memoInsert = (await old.run(`INSERT INTO memo VALUES ('d')`)).ok;
    await follow(old, fresh, { name: 'moving', publication: 'moving' });
    await copied(fresh);
    const next = async (db) => Number((await db.one(`SELECT last_value AS n FROM order_no`)).n);
    await sleep(500);
    for (let i = 0; i < 500; i += 1) await old.rows(`INSERT INTO orders VALUES (nextval('order_no'), 1)`);
    await caughtUp(old, 'moving');
    seen.sequence = { old: await next(old), fresh: await next(fresh), rows: (await all(fresh)).length };
    seen.clash = (await fresh.run(`INSERT INTO orders VALUES (nextval('order_no'), 1)`)).code;
    await fresh.rows('ALTER SUBSCRIPTION moving REFRESH SEQUENCES');
    await waitUntil(async () => (await next(fresh)) >= 500, '시퀀스 맞추기');
    seen.refreshed = await next(fresh);
    // 옛 DB에만 컬럼을 더한다
    await old.rows('ALTER TABLE orders ADD COLUMN memo text');
    await old.rows(`INSERT INTO orders VALUES (9001, 1, 'x')`);
    await sleep(1500);
    seen.slot = (await old.rows(book.codeOf('얼마나 늦고 얼마나 쌓였는지 보기'))).map((one) => ({ name: one.slot_name, behind: Number(one.behind) > 0, kept: Number(one.kept_wal) >= Number(one.behind) }));
    seen.afterColumn = { arrived: await amount(fresh, 9001) };
    await fresh.rows('ALTER TABLE orders ADD COLUMN memo text');
    await waitUntil(async () => (await amount(fresh, 9001)) === 1, '컬럼을 더한 뒤 이어지기', 20000);
    seen.resumed = true;
    return seen;
  },
  // 칸으로 골라 내보내면 맞는 행만 간다
  filtered: async () => {
    for (const db of [old, fresh]) await db.rows('CREATE TABLE orders (slot int, id int, amount int NOT NULL, PRIMARY KEY (slot, id))');
    await old.rows('INSERT INTO orders SELECT i % 1024, i, 100 FROM generate_series(0, 10239) i');
    await old.rows('CREATE PUBLICATION part FOR TABLE orders WHERE (slot BETWEEN 0 AND 127)');
    await follow(old, fresh, { name: 'part', publication: 'part' });
    await copied(fresh);
    await old.rows('UPDATE orders SET amount = 200 WHERE id < 2048');
    await caughtUp(old, 'part');
    const seen = await fresh.one('SELECT count(*)::int AS n, max(slot) AS top, count(*) FILTER (WHERE amount = 200)::int AS changed FROM orders');
    // 조건에 쓰는 컬럼이 키에 없으면 고치기를 내보내지 못한다
    await old.rows('CREATE TABLE loose (id int PRIMARY KEY, slot int)');
    await old.rows('INSERT INTO loose VALUES (1, 1)');
    await old.rows('CREATE PUBLICATION bad FOR TABLE loose WHERE (slot < 10)');
    return { ...seen, loose: (await old.run('UPDATE loose SET slot = 2')).code };
  },
};
report(await scenes[scene]());
process.exit(0);
