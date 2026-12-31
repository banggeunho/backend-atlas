// 옛 DB에서 새 DB로 저장을 넘기는 순간과 되돌아오는 길을 본다. 컨테이너 안에서 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { makePair } from '../split-common/pair.mjs';
import { report, session, sleep, waitBlocked, waitUntil } from '../tx-common/session.mjs';

const [scene, option] = process.argv.slice(2);
const book = openChapter('data-split/10-cutover');
const { main, old, fresh, follow, copied, caughtUp } = await makePair();
const statements = (title) => book.codeOf(title).replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean);
const many = async (db, title) => { for (const one of statements(title)) await db.rows(one); };

await main.rows('CREATE ROLE shop LOGIN');
for (const db of [old, fresh]) {
  await db.rows('CREATE SEQUENCE order_no');
  await db.rows(`CREATE TABLE orders (id int PRIMARY KEY DEFAULT nextval('order_no'), amount int NOT NULL)`);
  await db.rows('GRANT SELECT ON orders TO shop');
  await db.rows('GRANT USAGE ON SEQUENCE order_no TO shop');
}
await old.rows('GRANT INSERT, UPDATE, DELETE ON orders TO shop');
await old.rows('INSERT INTO orders (amount) SELECT 100 FROM generate_series(1, 1000)');
await old.rows('CREATE PUBLICATION moving FOR ALL TABLES, ALL SEQUENCES');
await follow(old, fresh, { name: 'moving', publication: 'moving' });
await copied(fresh);
await sleep(300);
const [oldApp, newApp] = await Promise.all([['old_db', 'lateServer'], ['new_db', 'server']].map(([database, name]) => session(name, { database, user: 'shop' })));
const amountOf = async (db, id) => (await db.one('SELECT amount FROM orders WHERE id = $1', [id]))?.amount ?? null;
const total = async (db) => (await db.one('SELECT count(*)::int AS n FROM orders')).n;
const opened = () => fresh.rows('GRANT INSERT, UPDATE, DELETE ON orders TO shop');

const handOver = async ({ back }) => {
  await many(old, '옛 DB의 저장을 닫기');
  await caughtUp(old, 'moving');
  await fresh.rows('ALTER SUBSCRIPTION moving REFRESH SEQUENCES');
  // 명령은 맞추기를 시작만 한다. 끝나기 전에 열면 번호가 뒤로 돌아간다.
  await waitUntil(async () => (await fresh.one(`SELECT bool_and(srsubstate = 'r') AS yes FROM pg_subscription_rel`)).yes, '시퀀스 맞추기');
  if (back) {
    await fresh.rows('ALTER SUBSCRIPTION moving DISABLE');
    await fresh.rows('CREATE PUBLICATION back FOR TABLE orders');
    await follow(fresh, old, { name: 'back', publication: 'back', copy: false, options: ', origin = none' });
  }
  await opened();
};

// 새 DB를 닫고 옛 DB로 돌아온다. 번호를 맞추기 전과 뒤에 새 주문을 넣어 본다
const comeBack = async () => {
  await many(fresh, '옛 DB의 저장을 닫기');
  await caughtUp(fresh, 'back');
  await old.rows('GRANT INSERT, UPDATE, DELETE ON orders TO shop');
  const add = () => oldApp.run('INSERT INTO orders (amount) VALUES (60)');
  const early = (await add()).code;
  await old.rows(`SELECT setval('order_no', (SELECT max(id) FROM orders))`);
  return { early, later: (await add()).ok, top: (await old.one('SELECT max(id) AS n FROM orders')).n };
};

const scenes = {
  // 설정만 바꾼 경우: 두 서버가 잠깐 서로 다른 DB에 쓴다
  naive: async () => {
    await opened();
    // 복제가 조금 늦는 사이를 만든다
    await fresh.rows('ALTER SUBSCRIPTION moving DISABLE');
    await oldApp.rows('UPDATE orders SET amount = 300 WHERE id = 1');
    await newApp.rows('UPDATE orders SET amount = 500 WHERE id = 1');
    await fresh.rows('ALTER SUBSCRIPTION moving ENABLE');
    await caughtUp(old, 'moving');
    const amount = await amountOf(fresh, 1);
    const saved = [await newApp.run('INSERT INTO orders VALUES (1001, 70)'), await oldApp.run('INSERT INTO orders (amount) VALUES (80)')];
    await sleep(1500);
    const errors = Number((await fresh.one(`SELECT apply_error_count + confl_insert_exists AS n FROM pg_stat_subscription_stats`)).n);
    return { amount, answered: saved.filter(({ ok }) => ok).length, arrived: (await total(fresh)) - 1000, stuck: errors > 0 };
  },
  careful: async () => {
    await oldApp.rows('UPDATE orders SET amount = 300 WHERE id = 1');
    await handOver({ back: false });
    const late = await oldApp.run('UPDATE orders SET amount = 400 WHERE id = 1');
    await newApp.rows('UPDATE orders SET amount = 500 WHERE id = 1');
    const refused = await oldApp.run('INSERT INTO orders (amount) VALUES (80)');
    const saved = [await newApp.run('INSERT INTO orders (amount) VALUES (70)'), await newApp.run('INSERT INTO orders (amount) VALUES (80)')];
    await sleep(500);
    return { refused: [late.code, refused.code], amount: await amountOf(fresh, 1), answered: saved.filter(({ ok }) => ok).length, arrived: (await total(fresh)) - 1000 };
  },
  // 진행 중인 저장이 끝난 뒤에 닫히고, 그 뒤에 온 저장은 거절된다
  closing: async () => {
    const watch = await session('watch', { database: 'old_db' });
    await oldApp.rows('BEGIN');
    await oldApp.rows('UPDATE orders SET amount = 300 WHERE id = 1');
    const closing = many(old, '옛 DB의 저장을 닫기');
    await waitBlocked(watch, old.pid);
    const late = await session('late', { database: 'old_db', user: 'shop' });
    const waiting = late.run('UPDATE orders SET amount = 999 WHERE id = 2');
    await waitBlocked(watch, late.pid);
    const reading = (await watch.one('SELECT count(*)::int AS n FROM orders')).n;
    await oldApp.rows('COMMIT');
    await closing;
    return { first: await amountOf(old, 1), late: (await waiting).code, second: await amountOf(old, 2), reading };
  },
  // 넘긴 뒤 새 주문 200건을 받고, 문제가 생겨 옛 DB로 돌아온다
  back: async () => {
    const back = option === 'reverse';
    await handOver({ back });
    for (let i = 0; i < 200; i += 1) await newApp.rows('INSERT INTO orders (amount) VALUES (50)');
    await newApp.rows('UPDATE orders SET amount = 900 WHERE id = 5');
    if (back) await caughtUp(fresh, 'back');
    const seen = { missing: (await total(fresh)) - (await total(old)), amount: await amountOf(old, 5), behindLoop: await amountOf(fresh, 5) };
    return back ? { ...seen, ...(await comeBack()) } : seen;
  },
  compare: async () => {
    const sql = book.codeOf('구간마다 지문 만들기');
    const differ = async () => {
      const [a, b] = await Promise.all([old, fresh].map((db) => db.client.query(sql, [1, 1001])));
      const [left, right] = [a, b].map(({ rows }) => new Map(rows.map((row) => [Number(row.part), JSON.stringify(row)])));
      return [...new Set([...left.keys(), ...right.keys()])].filter((part) => left.get(part) !== right.get(part)).sort((x, y) => x - y);
    };
    const same = await differ();
    await fresh.rows('ALTER SUBSCRIPTION moving DISABLE');
    await fresh.rows('UPDATE orders SET amount = 1 WHERE id = 555');
    await fresh.rows('DELETE FROM orders WHERE id = 1000');
    return { same, after: await differ(), counts: [await total(old), await total(fresh)] };
  },
};
report(await scenes[scene]());
process.exit(0);
