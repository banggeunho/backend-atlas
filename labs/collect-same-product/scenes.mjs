// 연결 표의 SQL을 여러 연결로 겹쳐 돌린다.
import { inTransaction, named } from '../dtx-common/databases.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const source = openChapter('data-collection/09-same-product').codeOf('잇고, 떼고, 다시 잇지 않기');
const [schema] = source.split(/^-- autoLink/m);
const sql = named(source.slice(schema.length));
const [auto, person, watch] = await Promise.all(['auto', 'person', 'watch'].map((name) => session(name)));
await auto.rows(`DROP TABLE IF EXISTS link, item, listing;
  CREATE TABLE listing (id bigint PRIMARY KEY, vendor text, product_key text, ver int NOT NULL DEFAULT 1, hold boolean NOT NULL DEFAULT false);
  CREATE TABLE item (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, gtin text, pack int NOT NULL, UNIQUE (gtin, pack)); ${schema}
  INSERT INTO item (gtin, pack) VALUES ('g1', 1), ('g1', 2); INSERT INTO listing VALUES (5502, 'da', '5502')`);
const link = (db, item, ver = 1) => db.run(sql.autoLink, [5502, item, '번호가 같음', ver]);
const split = () => person.run(sql.split, [5502, 1, '2개입', '사람', 1]);

const first = (await link(auto, 1)).count;
const second = (await link(auto, 2)).count; // 한 상품이 둘에 붙지 못한다
// 사람이 떼고 커밋하기 전에 자동 작업이 온다.
await person.rows('BEGIN');
await split();
const waiting = link(auto, 1);
await waitBlocked(watch, auto.pid);
await person.rows('COMMIT');
const during = await waiting;
const nextNight = (await link(auto, 1)).count;
const twice = (await split()).count; // 답을 잃고 다시 보낸 결정
// 정체가 바뀌어 멈춰 둔 상품에는 옛 정보로도, 새 정보로도 잇지 못한다.
await person.rows('UPDATE listing SET ver = 2, hold = true');
const stale = (await link(auto, 2)).count;
const held = (await link(auto, 2, 2)).count;
await person.rows('UPDATE listing SET hold = false');
const moved = await inTransaction(person, async () => (await link(person, 2, 2)).count);
const back = (await link(auto, 1, 2)).count;
const rows = await auto.rows('SELECT item_id::int AS item, same FROM link ORDER BY item_id');

// 두 판매처의 새 상품이 함께 온다.
const add = `INSERT INTO item (gtin, pack) VALUES ($1, 1) ON CONFLICT DO NOTHING RETURNING id`;
const together = async (gtin) => {
  await auto.rows('BEGIN');
  await auto.rows(add, [gtin]);
  const other = person.run(add, [gtin]);
  if (gtin) await waitBlocked(watch, person.pid);
  await auto.rows('COMMIT');
  await other;
  return (await auto.one('SELECT count(*)::int AS n FROM item WHERE gtin IS NOT DISTINCT FROM $1', [gtin])).n;
};
const news = [await together('g9'), await together(null)];
await Promise.all([auto, person, watch].map((db) => db.end()));
report({ first, second, during: during.count, nextNight, stale, twice, held, moved, back, rows, news });
