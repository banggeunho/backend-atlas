// 판매자와 시간으로 정렬한 300만 줄에서 정렬에 없는 열로 묻는다. 건너뛰기 인덱스와 프로젝션이 읽는 줄을 견준다.
import { eventsSql, n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/09-second-order');
const TABLE = 'CREATE TABLE NAME (at DateTime, seller_id UInt32, visitor_id UInt32, event LowCardinality(String), page String) ENGINE = MergeTree ORDER BY (seller_id, at)';
const INDEX = book.codeOf('건너뛰기 인덱스를 더하기').split(';').map((one) => one.trim()).filter(Boolean);
const PROJECTION = book.codeOf('방문자 순서로 한 벌 더 저장하기').split(';').map((one) => one.trim()).filter(Boolean);
const VISITOR = 'SELECT at, page FROM events WHERE visitor_id = 1234';
const BUY = "SELECT count(), uniq(visitor_id) FROM events WHERE event = 'buy'";
const SMALL = { max_threads: 1, max_insert_threads: 1, min_insert_block_size_rows: 250_000, max_insert_block_size: 250_000 };
const make = async (ch, name, changes = []) => {
  await ch.run(TABLE.replace('NAME', name));
  for (const sql of changes) await ch.run(sql.replace('ALTER TABLE events', `ALTER TABLE ${name}`), { settings: { mutations_sync: 1 } });
  await ch.run(`INSERT INTO ${name} ${eventsSql()}`, { settings: SMALL });
  await ch.run(`OPTIMIZE TABLE ${name} FINAL`);
};
const read = async (ch, name, sql) => n((await ch.cost(sql.replace('FROM events', `FROM ${name}`))).read_rows);
const disk = async (ch, name) => `${((await ch.one(`SELECT sum(bytes_on_disk) AS b FROM system.parts WHERE active AND table = '${name}'`)).b / 1e6).toFixed(0)}MB`;

export const prepare = async (ch) => {
  await make(ch, 'plain');
  await make(ch, 'bloom', INDEX);
  await make(ch, 'ranges', ['ALTER TABLE events ADD INDEX by_visitor visitor_id TYPE minmax', 'ALTER TABLE events MATERIALIZE INDEX by_visitor']);
  await make(ch, 'kinds', ['ALTER TABLE events ADD INDEX by_event event TYPE set(10)', 'ALTER TABLE events MATERIALIZE INDEX by_event']);
  await make(ch, 'twice', PROJECTION);
};
export const T1 = async (ch) => {
  const rows = [];
  for (const [label, name, sql] of [
    ['방문자 하나, 인덱스 없음', 'plain', VISITOR], ['방문자 하나, bloom_filter', 'bloom', VISITOR], ['방문자 하나, minmax', 'ranges', VISITOR],
    ['구매만(2%), 인덱스 없음', 'plain', BUY], ['구매만(2%), set', 'kinds', BUY],
  ]) rows.push([label, await read(ch, name, sql)]);
  return rows;
};
export const T2 = async (ch) => {
  const rows = [];
  for (const [label, name] of [['정렬 하나만', 'plain'], ['bloom_filter 인덱스', 'bloom'], ['방문자 순서의 프로젝션', 'twice']]) rows.push([label, await read(ch, name, VISITOR), await disk(ch, name)]);
  return rows;
};
/** 있던 줄에는 저절로 만들어지지 않는다 */
export const onlyNew = async (ch) => {
  await ch.run(TABLE.replace('NAME', 'later'));
  await ch.run(`INSERT INTO later ${eventsSql({ rows: 100_000 })}`);
  await ch.run(INDEX[0].replace('ALTER TABLE events', 'ALTER TABLE later'));
  const size = async () => (await ch.one("SELECT sum(secondary_indices_compressed_bytes) AS b FROM system.parts WHERE active AND table = 'later'")).b;
  const before = await size();
  await ch.run(INDEX[1].replace('ALTER TABLE events', 'ALTER TABLE later'), { settings: { mutations_sync: 1 } });
  return [before, (await size()) > 0];
};
export const onlyNewProjection = async (ch) => {
  await ch.run(TABLE.replace('NAME', 'later_twice'));
  await ch.run(`INSERT INTO later_twice ${eventsSql({ rows: 100_000 })}`);
  const count = async () => Number((await ch.one("SELECT count() AS c FROM system.projection_parts WHERE active AND table = 'later_twice'")).c);
  await ch.run(PROJECTION[0].replace('ALTER TABLE events', 'ALTER TABLE later_twice'));
  const before = await count();
  await ch.run(PROJECTION[1].replace('ALTER TABLE events', 'ALTER TABLE later_twice'), { settings: { mutations_sync: 1 } });
  return [before, await count()];
};
/** EXPLAIN에 준 묶음이 보이려면 읽는 도중에 쓰는 설정을 꺼야 한다. [건너뛴 뒤 묶음, 앞 묶음] */
export const explained = async (ch) => {
  const { text } = await ch.run(`EXPLAIN indexes = 1 ${VISITOR.replace('FROM events', 'FROM bloom')} SETTINGS use_query_condition_cache = 0, use_skip_indexes_on_data_read = 0`);
  return text.slice(text.indexOf('Skip')).match(/Granules: (\d+)\/(\d+)/).slice(1).map(Number);
};
/** 있던 줄의 인덱스는 합쳐질 때 생긴다 */
export const afterMerge = async (ch) => {
  await ch.run(TABLE.replace('NAME', 'merged'));
  for (const from of ['2026-12-01', '2026-12-11']) await ch.run(`INSERT INTO merged ${eventsSql({ rows: 50_000, from })}`);
  await ch.run(INDEX[0].replace('ALTER TABLE events', 'ALTER TABLE merged'));
  await ch.run('OPTIMIZE TABLE merged FINAL');
  return (await ch.one("SELECT sum(secondary_indices_compressed_bytes) AS b FROM system.parts WHERE active AND table = 'merged'")).b > 0;
};
