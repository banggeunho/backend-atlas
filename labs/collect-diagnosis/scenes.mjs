// 같은 까닭의 상품을 조회로 세고, 멈춘 전송을 다시 켰을 때 무엇이 나가는지 본다.
import { named } from '../dtx-common/databases.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';
import { makeWorld } from './world.mjs';

const book = openChapter('data-collection/15-diagnosis');
const count = named(book.codeOf('같은 까닭의 상품 세기'));
const stop = named(book.codeOf('멈춘 판매처를 빼고 집기'));
const line = named(openChapter('data-collection/13-outbound-sync').codeOf('있어야 할 값을 적고 하나씩 보내기'));
const take = line.take.replace('ORDER BY', `${stop.unpaused.replace(/;\s*$/, '')}\n  ORDER BY`);
const db = await session('admin');
await db.rows(`DROP TABLE IF EXISTS outbound, link, offer, send_pause;
  CREATE TABLE link (vendor text, product_key int, item_id int, same boolean NOT NULL, why text NOT NULL, decided_by text NOT NULL, PRIMARY KEY (vendor, product_key, item_id));
  CREATE TABLE offer (vendor text, product_key int, rule_no int, sent_no int, price int, PRIMARY KEY (vendor, product_key, rule_no));
  CREATE TABLE send_pause (vendor text, case_no int, PRIMARY KEY (vendor, case_no));
  CREATE TABLE outbound (item_key text PRIMARY KEY, item_id int, want jsonb NOT NULL, want_no int NOT NULL DEFAULT 1, sent_no int NOT NULL DEFAULT 1, done_no int NOT NULL DEFAULT 1, try_no int NOT NULL DEFAULT 0, held_no int NOT NULL DEFAULT 0,
    reason text, rank int NOT NULL DEFAULT 4, busy_until timestamptz NOT NULL DEFAULT '-infinity', refresh_at timestamptz NOT NULL DEFAULT 'infinity')`);

const world = makeWorld();
const flat = world.flatMap((item) => item.offers.map((offer) => ({ vendor: offer.vendor, id: item.id, was: offer.price, now: offer.read.price, why: offer.vendor === 'ga' && item.byName ? 'name' : 'gtin' })));
const load = (statement, rows) => db.rows(statement, [JSON.stringify(rows)]);
await load(`INSERT INTO link SELECT vendor, id, id, true, why, 'auto' FROM json_to_recordset($1::json) AS r (vendor text, id int, why text)`, flat);
await load(`INSERT INTO offer SELECT vendor, id, rule_no, id, CASE rule_no WHEN 1 THEN was ELSE now END FROM json_to_recordset($1::json) AS r (vendor text, id int, was int, now int), generate_series(1, 2) AS rule_no`, flat);
await load(`INSERT INTO outbound (item_key, item_id, want, want_no, sent_no, held_no, reason)
  SELECT id::text, id, '{}', 2, 2, CASE WHEN held THEN 2 ELSE 0 END, CASE WHEN held THEN '사진 없음' END FROM json_to_recordset($1::json) AS r (id int, held boolean)`, world.map(({ id, cause }) => ({ id, held: cause === 'send' })));

const wrong = new Set(world.filter((item) => item.wrong).map(({ id }) => id));
const tally = (ids) => [ids.length, ids.filter((id) => wrong.has(id)).length];
const byName = (await db.rows(count.byName, ['ga', 'name'])).map((row) => row.item_id);
// 새 규칙의 결과가 빠진 상품은 missing으로 나온다.
await db.rows('CREATE TEMP TABLE kept AS SELECT * FROM offer WHERE product_key = 1 AND rule_no = 2; DELETE FROM offer WHERE product_key = 1 AND rule_no = 2');
const missing = (await db.rows(count.byRule, ['na', 1, 2])).filter((row) => row.missing).map((row) => row.product_key);
await db.rows('INSERT INTO offer SELECT * FROM kept');
const byRule = (await db.rows(count.byRule, ['na', 1, 2])).map((row) => row.product_key);
const [held] = await db.rows(count.byHeld);
const heldIds = (await db.rows('SELECT item_id FROM outbound WHERE held_no = want_no')).map((row) => row.item_id);
const links = world.filter(({ cause }) => cause === 'link').length;
const counts = [tally(byName), tally(byRule), [held.items, tally(heldIds)[1]]];

// 1은 나와 이어짐, 2는 가하고만 이어짐, 3은 나와 이어졌지만 품절
await db.rows(`TRUNCATE outbound, link; INSERT INTO link VALUES ('na', 1, 1, true, 'gtin', 'auto'), ('ga', 2, 2, true, 'gtin', 'auto'), ('na', 2, 2, false, 'volume', 'kim'), ('na', 3, 3, true, 'gtin', 'auto');
  INSERT INTO outbound (item_key, item_id, want) SELECT 'item' || id, id, '{"price": 1}' FROM generate_series(1, 3) AS id`);
const want = (key, value, rank) => db.run(line.want, [key, value, rank]);
const drain = async () => {
  const sent = [];
  for (let job = await db.one(take); job; job = await db.one(take)) {
    sent.push([job.item_key, job.want]);
    await db.run(line.done, [job.item_key, job.try_no]);
  }
  return sent;
};
await want('item1', { price: 20000 }, 2);
await db.run(stop.pause, ['na', 1]);
await db.run(stop.pause, ['na', 1]);
await db.run(stop.pause, ['na', 2]);
await want('item2', { price: 5000 }, 2);
await want('item3', { soldOut: true }, 1);
// 품절을 보내기 전에 새 가격이 적히면 rank 1이 남지만 품절이 아니다.
await want('item1', { soldOut: true }, 1);
await want('item1', { price: 21000 }, 2);
const paused = await drain();
await want('item1', { price: 19200 }, 2);
await want('item1', { price: 18500 }, 2);
await db.run(stop.resume, ['na', 1]);
const still = await drain();
await db.run(stop.resume, ['na', 2]);
const resumed = await drain();
await db.end();
report({ counts, missing, links, paused, still, resumed });
