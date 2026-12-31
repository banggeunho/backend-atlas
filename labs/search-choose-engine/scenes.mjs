// PostgreSQL만으로 상품을 찾을 때 살펴보는 상품의 수와, 방법마다 나오는 상품을 본다.
import { makeProducts } from '../search-common/products.mjs';

const COUNT = 30_000;
const NAMES = ['나이키 운동화', '나이키운동화', '여름 운동화를 모음', '아이폰 케이스', '가죽 지갑'];
export const prepare = async (sql) => {
  await sql('CREATE EXTENSION pg_trgm');
  await sql('CREATE TABLE product (id int PRIMARY KEY, name text NOT NULL)');
  await sql('CREATE TABLE small (id int PRIMARY KEY, name text NOT NULL)');
  const insert = (table, rows) => sql(`INSERT INTO ${table} SELECT * FROM json_to_recordset('${JSON.stringify(rows)}') AS r(id int, name text)`);
  await insert('product', makeProducts(COUNT).map(({ id, name }) => ({ id, name })));
  await insert('small', NAMES.map((name, id) => ({ id, name })));
  await sql('VACUUM ANALYZE product');
};
const n = (value) => value.toLocaleString('en-US');
const walkPlan = (plan) => [plan, ...(plan.Plans ?? []).flatMap(walkPlan)];
// 표에서 꺼내 조건을 확인한 상품의 수
export const looked = async (sql, where) => {
  const [row] = await sql(`EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) SELECT id FROM product WHERE ${where}`);
  const found = Object.values(row)[0];
  const [{ Plan: plan }] = typeof found === 'string' ? JSON.parse(found) : found;
  const reads = walkPlan(plan).filter((node) => node['Relation Name'] === 'product' && node['Node Type'] !== 'Bitmap Index Scan');
  const total = reads.reduce((sum, node) => sum + (node['Actual Rows'] + (node['Rows Removed by Filter'] ?? 0) + (node['Rows Removed by Index Recheck'] ?? 0)) * node['Actual Loops'], 0);
  return [n(plan['Actual Rows']), n(total)];
};
const THREE = "name LIKE '%목도리%'";
const TWO = "name LIKE '%필통%'";
export const T1 = async (sql) => {
  const rows = [['“목도리”, 인덱스 없음', ...await looked(sql, THREE)]];
  await sql('CREATE INDEX product_trgm ON product USING gin (name gin_trgm_ops)');
  rows.push(['“목도리”, 세 글자 인덱스', ...await looked(sql, THREE)]);
  rows.push(['“필통”, 세 글자 인덱스', ...await looked(sql, TWO)]);
  await sql("CREATE INDEX product_words ON product USING gin (to_tsvector('simple', name))");
  rows.push(['“필통”, 단어 인덱스', ...await looked(sql, "to_tsvector('simple', name) @@ plainto_tsquery('simple', '필통')")]);
  return rows;
};
export const T2 = async (sql) => {
  const names = async (where) => (await sql(`SELECT id FROM small WHERE ${where} ORDER BY id`)).map(({ id }) => id);
  const rows = [];
  for (const words of ['운동화', '아이뽄']) {
    const results = [
      await names(`name LIKE '%${words}%'`),
      await names(`to_tsvector('simple', name) @@ plainto_tsquery('simple', '${words}')`),
      await names(`word_similarity('${words}', name) >= 0.3`),
    ];
    rows.push([words, ...results]);
  }
  return NAMES.slice(0, 4).map((name, id) => [name, ...rows[id === 3 ? 1 : 0].slice(1).map((ids) => (ids.includes(id) ? '나옴' : '안 나옴'))]);
};
