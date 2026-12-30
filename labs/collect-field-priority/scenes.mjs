// 수집과 담당자가 같은 상품의 이름을 함께 고친다.
import { inTransaction, named } from '../dtx-common/databases.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const book = openChapter('data-collection/10-field-priority');
const source = book.codeOf('출처마다 저장하고 다시 고르기');
const [schema] = source.split(/^-- lockItem/m);
const sql = named(source.slice(schema.length));
const { choose } = await book.evaluate('칸마다 정한 순서로 고르기', {}, ['choose']);
const [vendor, person, watch] = await Promise.all(['vendor', 'person', 'watch'].map((name) => session(name)));
await vendor.rows(`DROP TABLE IF EXISTS field_value, item, closed_source; CREATE TABLE closed_source (source text PRIMARY KEY); CREATE TABLE item (id bigint PRIMARY KEY, name text, name_from text); ${schema}`);
const reset = () => vendor.rows(`TRUNCATE field_value, item; INSERT INTO item VALUES (1, '[특가] 보온병', 'ga')`);
const shown = async () => (await watch.one('SELECT name FROM item')).name;

let turn = 0;
const write = (db, who, value, { lock, ver = (turn += 1), between = async () => {} }) => inTransaction(db, async () => {
  if (lock) await db.rows(sql.lockItem, [1]);
  await db.rows(sql.putValue, [1, 'name', who, value, ver, null, null]);
  const best = choose('name', await db.rows(sql.readValues, [1, 'name'])) ?? { value: null, source: null };
  await between();
  return (await db.run(sql.show, [1, best.value, best.source])).count;
});
const direct = async () => {
  await reset();
  await person.rows(`UPDATE item SET name = '보온병'`);
  await vendor.rows(`UPDATE item SET name = '[특가] 보온병'`);
  return shown();
};
const sideBySide = async (lock) => {
  await reset();
  let editing;
  await write(vendor, 'ga', '[특가] 보온병', { lock, between: async () => {
    editing = write(person, 'person', '보온병', { lock });
    await (lock ? waitBlocked(watch, person.pid) : editing);
  } });
  await editing;
  return shown();
};
const names = [await direct(), await sideBySide(false), await sideBySide(true)];
const again = await write(vendor, 'ga', '[특가] 보온병 II', { lock: true });
// 이름이 없던 상품에 이름이 생긴 것도 바뀐 것으로 센다.
await vendor.rows('UPDATE item SET name = NULL, name_from = NULL');
const fromNull = await write(vendor, 'ga', '보온병', { lock: true });
// 늦게 온 옛 원문과, 푼 뒤에 다시 온 담당자의 요청은 0줄이다. 모두 비면 이름도 비운다.
await reset();
await write(vendor, 'ga', '새 이름', { lock: true, ver: 20 });
await write(vendor, 'ga', '옛 이름', { lock: true, ver: 19 });
const kept = await shown();
await write(person, 'person', '고친 이름', { lock: true, ver: 1 });
await write(person, 'person', null, { lock: true, ver: 2 });
await write(person, 'person', '고친 이름', { lock: true, ver: 1 });
const released = await shown();
await write(vendor, 'ga', null, { lock: true, ver: 21 });
const empty = await shown();
// 거래가 끝난 판매처의 값은 남아 있어도 뽑히지 않는다.
await write(vendor, 'na', '나의 이름', { lock: true, ver: 22 });
await write(vendor, 'ga', '가의 이름', { lock: true, ver: 22 });
await vendor.rows(`INSERT INTO closed_source VALUES ('na')`);
await write(vendor, 'ga', '가의 이름', { lock: true, ver: 23 });
const closed = await shown();
await Promise.all([vendor, person, watch].map((db) => db.end()));
report({ names, again, fromNull, kept, released, empty, closed });
