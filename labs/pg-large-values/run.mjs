// 상품 정보의 크기와 압축되는 정도를 바꿔, 읽을 때의 버퍼 접근과 고칠 때의 WAL을 견준다.
import { readFileSync, writeFileSync } from 'node:fs';
import { start } from '../pg-joins/server.mjs';

const VERSION = process.env.PG_VERSION ?? '19.0';
const ROWS = 2000;
const LIST = 'WHERE id BETWEEN 1001 AND 1020';
const pg = start('node-pg-large-values', `postgres:${VERSION}-trixie`);
// 끄면 체크포인트 뒤에 붙는 전체 페이지 기록을 빼고 고친 만큼만 잰다.
const fullPages = (value) => {
  pg.sql(`ALTER SYSTEM SET full_page_writes = ${value}`);
  pg.sql('SELECT pg_reload_conf()');
  pg.sql('SELECT pg_sleep(0.2)');
};

const accesses = (line) => [...line.matchAll(/(?:hit|read)=(\d+)/g)].reduce((sum, [, count]) => sum + Number(count), 0);
// 새 연결의 첫 실행에는 시스템 테이블을 찾는 몫이 섞이므로 같은 연결에서 둘째 실행을 읽는다.
const secondPlan = (options, query) => {
  const once = `EXPLAIN (ANALYZE, BUFFERS, ${options} TIMING OFF, SUMMARY OFF) ${query}`;
  return pg.sql(`${once}; SELECT '=='; ${once}`).split('\n==\n')[1];
};
// 값을 내보낼 때 읽은 몫은 실행 계획의 맨 윗줄에 들어 있지 않고 Serialization 아래에 따로 나온다.
const read = (query) => {
  const plan = secondPlan('SERIALIZE TEXT,', query);
  const scan = accesses(plan.split(/Planning|Serialization/)[0].match(/Buffers: .*/)?.[0] ?? '');
  const output = accesses(plan.match(/Serialization:.*\n\s*Buffers: .*/)?.[0] ?? '');
  return scan + output;
};
const walPerRow = (statement, rows = 100) => {
  const before = pg.sql('SELECT pg_current_wal_insert_lsn()');
  pg.sql(statement);
  return Math.round(Number(pg.sql(`SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), '${before}')`)) / rows);
};

const FILL = {
  random: (bytes) => `(SELECT left(string_agg(md5((i * 100000 + k)::text), ''), ${bytes}) FROM generate_series(1, ceil(${bytes} / 32.0)::int) k)`,
  repeated: (bytes) => `left(repeat('<p>Soft cotton. Machine wash cold.</p>', ceil(${bytes} / 38.0)::int), ${bytes})`,
};
const load = (fill, bytes) => {
  pg.sql('DROP TABLE IF EXISTS product_detail, product');
  pg.file('pg-common/schema.sql', { tables: 'product' });
  pg.sql(`INSERT INTO product SELECT i, '2026-01-01', 1, 1, 1, 1000, '상품 ' || lpad(i::text, 7, '0'),
    jsonb_build_object('color', 'c' || i % 20, 'size', i % 10, 'desc', ${FILL[fill](bytes)}) FROM generate_series(1::bigint, ${ROWS}) i`);
  pg.sql('VACUUM (FREEZE, ANALYZE) product');
};
const stored = () => {
  const [logical, column, method, table, toast] = pg.sql(`SELECT round(avg(octet_length(attrs::text))), round(avg(pg_column_size(attrs))), coalesce(max(pg_column_compression(attrs)), '없음'),
    pg_relation_size('product') / 8192, pg_relation_size((SELECT reltoastrelid FROM pg_class WHERE oid = 'product'::regclass)) / 8192 FROM product`).split('|');
  return { logical: Number(logical), stored: Number(column), method, tablePages: Number(table), toastPages: Number(toast) };
};
const SETCOLOR = `UPDATE product SET attrs = jsonb_set(attrs, '{color}', '"zz"')`;
const measure = (fill, bytes) => {
  load(fill, bytes);
  const reads = (where) => ({ name: read(`SELECT name FROM product ${where}`), color: read(`SELECT attrs->>'color' FROM product ${where}`), whole: read(`SELECT attrs FROM product ${where}`) });
  return {
    fill, bytes, ...stored(), all: reads(''), list: reads(LIST),
    wal: { price: walPerRow('UPDATE product SET price = price + 1 WHERE id BETWEEN 101 AND 200'), color: walPerRow(`${SETCOLOR} WHERE id BETWEEN 1101 AND 1200`) },
  };
};

// 같은 상품 정보를 네 가지로 나눠 담고 목록 읽기와 색상 고치기를 견준다.
const LAYOUTS = {
  jsonb: { color: `attrs->>'color'`, change: SETCOLOR, prepare: '' },
  column: { color: 'color', change: `UPDATE product SET color = 'zz'`, prepare: `ALTER TABLE product ADD color text; UPDATE product SET color = attrs->>'color', attrs = attrs - 'color'` },
  split: { color: `attrs->>'color'`, change: SETCOLOR, prepare: `ALTER TABLE product ADD description text; UPDATE product SET description = attrs->>'desc', attrs = attrs - 'desc'` },
  team: { color: 'color', change: `UPDATE product SET color = 'zz'`, prepare: `ALTER TABLE product ADD color text, ADD description text; UPDATE product SET color = attrs->>'color', description = attrs->>'desc', attrs = attrs - 'color' - 'desc'` },
  table: { color: `attrs->>'color'`, change: SETCOLOR, prepare: `CREATE TABLE product_detail AS SELECT id AS product_id, attrs->>'desc' AS description FROM product; UPDATE product SET attrs = attrs - 'desc'` },
};
const layout = (bytes) => ([name, { color, change, prepare }]) => {
  load('random', bytes);
  if (prepare) pg.sql(`${prepare}; VACUUM FULL product; VACUUM (FREEZE, ANALYZE) product`);
  return { name, bytes, tablePages: stored().tablePages, all: { name: read('SELECT name FROM product'), color: read(`SELECT ${color} FROM product`) }, listColor: read(`SELECT ${color} FROM product ${LIST}`), wal: walPerRow(`${change} WHERE id BETWEEN 1101 AND 1200`) };
};

// SERIALIZE 없이 보면 떼어 둔 값을 읽는 몫이 계획에 나오지 않는다.
const shown = () => accesses(secondPlan('', `SELECT attrs FROM product ${LIST}`).match(/Buffers: .*/)[0]);

// 접근이 어디에서 나왔는지는 실행 계획에 없어 누적 통계의 차이로 나눈다. 두 번 실행한 연결에서 한 번 실행한 연결을 뺀다.
const PARTS = ['heap', 'idx', 'toast', 'tidx'];
const countParts = (times) => {
  const total = () => pg.sql(`SELECT ${PARTS.map((part) => `${part}_blks_hit + ${part}_blks_read`)} FROM pg_statio_user_tables WHERE relname = 'product'`).split('|').map(Number);
  const before = total();
  pg.sql(Array(times).fill(`SELECT attrs->>'color' FROM product ${LIST}`).join('; '));
  return total().map((count, i) => count - before[i]);
};
const touched = () => {
  const [once, twice] = [countParts(1), countParts(2)];
  return Object.fromEntries(PARTS.map((part, i) => [part, twice[i] - once[i]]));
};

// 기본 설정처럼 전체 페이지 기록을 켜고 체크포인트 바로 뒤에 한 행만 고친다.
const afterCheckpoint = (statement) => {
  pg.sql('CHECKPOINT');
  return walPerRow(statement, 1);
};
const updates = () => {
  const resaved = walPerRow('UPDATE product SET price = price + 1, attrs = attrs::text::jsonb WHERE id BETWEEN 1301 AND 1400');
  fullPages('on');
  const first = {
    price: afterCheckpoint('UPDATE product SET price = price + 1 WHERE id = 1501'),
    color: afterCheckpoint(`${SETCOLOR} WHERE id = 1701`),
  };
  fullPages('off');
  return { resaved, afterCheckpoint: first };
};
const wholeValue = () => { load('random', 50000); return { shown: shown(), touched: touched(), ...updates() }; };

// 원고의 명령과 문장을 그대로 읽어 실행한다.
const manuscript = readFileSync(new URL('../../content/postgresql/08-large-values.json', import.meta.url), 'utf8');
const serialized = () => {
  load('random', 50000);
  const [command] = manuscript.match(/EXPLAIN \(ANALYZE, BUFFERS, SERIALIZE TEXT\)/);
  const once = `${command} SELECT attrs FROM product ${LIST}`;
  const plan = pg.sql(`${once}; SELECT '=='; ${once}`).split('\n==\n')[1];
  const [scan, output] = [plan.split(/Planning|Serialization/)[0], plan.match(/Serialization:[\s\S]*?Buffers: .*/)[0]].map((part) => accesses(part.match(/Buffers: .*/)[0]));
  return { scan, output };
};

const [ALTER, ALIGN, REMOVE] = JSON.parse(manuscript).sections.flatMap(({ blocks }) => blocks).find(({ code }) => code?.source.includes('ADD COLUMN')).code.source.split(/;\s*/);
const range = (statement, from) => statement.replace(/BETWEEN \d+ AND \d+/, `BETWEEN ${from} AND ${from + 499}`);
const inTurns = (statement, between = () => {}) => [1, 501, 1001, 1501].forEach((from) => {
  pg.sql(range(statement, from));
  pg.sql('VACUUM product');
  between(from);
});
// 배포 단계마다 앱이 저장하는 곳이 다르다.
const KEYS = { color: 'color', description: 'desc' };
const inKey = (column, value) => `attrs = jsonb_set(attrs, '{${KEYS[column]}}', '"${value}"')`;
const save = {
  old: (id, column, value) => pg.sql(`UPDATE product SET ${inKey(column, value)} WHERE id = ${id}`),
  both: (id, column, value) => pg.sql(`UPDATE product SET ${column} = '${value}', ${inKey(column, value)} WHERE id = ${id}`),
  fresh: (id, column, value) => pg.sql(`UPDATE product SET ${column} = '${value}' WHERE id = ${id}`),
};
const count = (where) => Number(pg.sql(`SELECT count(*) FROM product WHERE ${where}`));
const DIFFERENT = `color IS DISTINCT FROM attrs->>'color' OR description IS DISTINCT FROM attrs->>'desc'`;
const values = () => pg.sql('SELECT (SELECT color FROM product WHERE id = 1), (SELECT description FROM product WHERE id = 2)').split('|');
const tried = (statement) => pg.sql(`BEGIN; ${statement}; SELECT color FROM product WHERE id = 1; ROLLBACK`).trim();
const migrate = () => {
  load('random', 50000);
  pg.sql(ALTER);
  // ② 새 앱이 두 곳에 저장한 상품을 아직 남아 있는 옛 앱이 다시 고친다.
  Object.keys(KEYS).forEach((column, i) => { save.both(i + 1, column, 'first'); save.old(i + 1, column, 'second'); });
  const conflicted = values();
  const onlyEmpty = tried(`UPDATE product SET color = coalesce(color, attrs->>'color') WHERE id = 1`);
  // ③ 값을 맞추는 동안에도 앱은 두 곳에 저장한다. 하나는 이미 지나간 번호, 하나는 아직 남은 번호다.
  inTurns(ALIGN, (from) => { if (from === 501) [3, 1600].forEach((id) => save.both(id, 'color', 'during')); });
  const aligned = { values: values(), different: count(DIFFERENT), during: count(`color = 'during'`), lost: count('color IS NULL OR description IS NULL') };
  // ⑤ 새 컬럼에만 저장한 뒤에 ③을 다시 실행하면 옛 값으로 덮인다.
  Object.keys(KEYS).forEach((column, i) => save.fresh(i + 1, column, 'third'));
  const alignedLate = tried(range(ALIGN, 1));
  inTurns(REMOVE);
  const removed = { values: values(), left: count(`attrs ?| array['color', 'desc']`), lost: count('color IS NULL OR description IS NULL') };
  return { conflicted, onlyEmpty, aligned, alignedLate, removed, listColor: read(`SELECT color FROM product ${LIST}`), wal: walPerRow(`UPDATE product SET color = 'zz' WHERE id BETWEEN 1101 AND 1200`) };
};

const find = (where) => {
  const plan = pg.sql(`EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, SUMMARY OFF) SELECT id FROM product WHERE ${where}`).split('Planning:')[0];
  const [, expected, actual] = plan.match(/rows=(\d+) width=\d+\) \(actual rows=([\d.]+)/);
  return { where, expected: Number(expected), actual: Number(actual), buffers: accesses(plan.match(/Buffers: .*/)[0]), index: plan.match(/Index Scan (?:on|using) (\w+)/)?.[1] ?? null };
};
const CONDITIONS = [`attrs @> '{"color":"c7"}'`, `attrs @> '{"model":"M-777"}'`, `attrs ? 'model'`, `attrs ? 'none'`, `attrs->>'color' = 'c7'`, `attrs->>'model' = 'M-777'`, `(attrs->>'size')::int = 7`];
const filters = () => {
  pg.sql('DROP TABLE IF EXISTS product_detail, product');
  pg.file('pg-common/schema.sql', { tables: 'product' });
  pg.file('pg-common/load.sql', { tables: 'product', product_rows: 200000 });
  pg.sql(`UPDATE product SET attrs = jsonb_build_object('color', 'c' || (hashint8extended(id, 51) & 1023) % 20, 'size', (hashint8extended(id, 52) & 1023) % 10, 'model', 'M-' || id)`);
  pg.sql('VACUUM FULL product; VACUUM ANALYZE product');
  const under = (index) => {
    if (index) pg.sql(`CREATE INDEX attrs_find ON product ${index}; ANALYZE product`);
    const found = CONDITIONS.map(find);
    if (index) pg.sql('DROP INDEX attrs_find');
    return { index, found };
  };
  return [null, 'USING gin (attrs)', `((attrs->>'color'))`].map(under);
};
// 인덱스를 만들지 않고 식의 통계만 만든다.
const expressionStatistics = () => {
  pg.sql(`CREATE STATISTICS color_value ON (attrs->>'color') FROM product; ANALYZE product`);
  return find(`attrs->>'color' = 'c7'`);
};

const measures = {
  compression: () => pg.sql('SHOW default_toast_compression'),
  sizes: () => ['random', 'repeated'].flatMap((fill) => [900, 1750, 4000, 50000].map((bytes) => measure(fill, bytes))),
  layouts: () => [1750, 50000].flatMap((bytes) => Object.entries(LAYOUTS).map(layout(bytes))),
  wholeValue, serialized, migrated: migrate, filters,
  // filters가 만든 상품을 그대로 쓴다.
  expression: expressionStatistics,
};
// 이름을 주면 그 관찰만 다시 하고 나머지는 저장된 값을 둔다.
const chosen = process.argv.slice(2);
const names = chosen.length ? chosen : Object.keys(measures);
const file = new URL(`observed-${VERSION}.json`, import.meta.url);
const kept = chosen.length ? JSON.parse(readFileSync(file, 'utf8')) : {};
try {
  pg.ready();
  fullPages('off');
  const observed = Object.fromEntries(names.map((name) => [name, measures[name]()]));
  const peakMiB = Math.max(kept.peakMiB ?? 0, Math.round(pg.peak() / 1024 ** 2));
  writeFileSync(file, `${JSON.stringify({ ...kept, version: VERSION, rows: ROWS, ...observed, peakMiB }, null, 2)}\n`);
  console.log('끝');
} finally {
  pg.stop();
}
