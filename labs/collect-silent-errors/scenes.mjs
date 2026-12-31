// 붙잡은 실행을 놓아주고, 틀린 실행을 되돌린다.
import { inTransaction, named } from '../dtx-common/databases.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const sql = named(openChapter('data-collection/12-silent-errors').codeOf('붙잡은 것을 반영하고, 틀리면 되돌리기'));
const db = await session('admin');
await db.rows(`DROP TABLE IF EXISTS offer, change, run, replaced;
  CREATE TABLE run (run_id int PRIMARY KEY, state text NOT NULL);
  CREATE TABLE offer (product_key int PRIMARY KEY, price int NOT NULL, sent_no int NOT NULL, seen_at timestamptz NOT NULL, sell_until timestamptz NOT NULL, run_id int NOT NULL);
  CREATE TABLE change (run_id int, product_key int, price int, seen_at timestamptz, sent_no int, PRIMARY KEY (run_id, product_key));
  CREATE TABLE replaced (by_run int, product_key int, price int, seen_at timestamptz, sell_until timestamptz, run_id int, PRIMARY KEY (by_run, product_key))`);
const count = async (text, params) => (await db.run(text, params)).count;

// 1번은 어제, 2번은 틀린 실행(900개), 3번은 맞는 값으로 고친 조회(120개).
const reset = () => db.rows(`TRUNCATE offer, change, run, replaced;
  INSERT INTO run VALUES (1, 'passed'), (2, 'held'), (3, 'passed'), (4, 'passed');
  INSERT INTO offer SELECT i, 38000 + i, i, now() - interval '1 day', now(), 1 FROM generate_series(1, 1000) i;
  INSERT INTO change SELECT 2, i, 3800, now(), 1000 + i FROM generate_series(1, 900) i`);
const fixSome = () => db.rows(`INSERT INTO change SELECT 3, product_key, 40000, now(), 5000 + product_key FROM offer WHERE product_key <= 120`);
// 놓아주기와 반영은 한 트랜잭션이다.
const release = async (run) => inTransaction(db, async () => ({ passed: await count(sql.pass, [run]), applied: await count(sql.apply, [run]) }));
const badDay = async () => {
  await reset();
  const early = await count(sql.apply, [2]);
  const once = await release(2);
  const twice = await release(2);
  const [passed, applied] = [[once.passed, twice.passed], [once.applied, twice.applied]];
  await fixSome();
  const fixed = await count(sql.apply, [3]);
  return { early, passed, applied, fixed };
};
const wrong = async () => (await db.one(`SELECT count(*)::int AS n FROM offer WHERE price <> CASE WHEN product_key <= 120 THEN 40000 ELSE 38000 + product_key END`)).n;

const steps = await badDay();
const all = await count(sql.undo.replace('AND o.run_id = $1', ''), [2]);
const everything = { changed: all, wrong: await wrong() };
await badDay();
const mine = { changed: await count(sql.undo, [2]), wrong: await wrong() };
const again = await count(sql.undo, [2]);
const { old } = await db.one(`SELECT count(*)::int AS old FROM offer WHERE run_id = 1 AND product_key <= 900 AND seen_at < now() - interval '23 hours' AND sell_until <= now()`);

// 붙잡힌 사이에 더 새 실행이 먼저 반영되면, 놓아준 옛 값은 그 상품을 덮지 않는다.
await reset();
await fixSome();
await count(sql.apply, [3]);
await count(sql.pass, [2]);
const late = await count(sql.apply, [2]);

// 틀린 실행이 둘 이어졌으면 나중 것부터 되돌린다.
await reset();
await count(sql.pass, [2]);
await count(sql.apply, [2]);
await db.rows('INSERT INTO change SELECT 4, i, 380, now(), 7000 + i FROM generate_series(1, 10) i');
await count(sql.apply, [4]);
const back = async (run) => (await count(sql.undo, [run]));
const last = await back(4);
const { at_two } = await db.one('SELECT count(*)::int AS at_two FROM offer WHERE product_key <= 10 AND run_id = 2 AND price = 3800');
await back(2);
const first = await db.one('SELECT price, run_id FROM offer WHERE product_key = 1');
const chain = { counts: [last, at_two], price: first.price, run: first.run_id };
// 붙잡힌 사이에 늦은 답이 들어왔으면, 되돌릴 때 모을 때의 값이 아니라 덮은 값으로 간다.
await reset();
await db.rows('UPDATE offer SET price = 40000, sent_no = 900 WHERE product_key = 5');
await count(sql.pass, [2]);
await count(sql.apply, [2]);
await back(2);
const covered = (await db.one('SELECT price FROM offer WHERE product_key = 5')).price;
await db.end();
report({ steps, everything, mine, again, old, late, chain, covered });
