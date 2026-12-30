// 뜻이 같은 값과 다른 값을 줄의 해시로 가려낸다. BigQuery의 함수 둘은 같은 일을 하는 매크로로 맞춘다.
import { openDuck } from '../dw-common/duck.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/13-fingerprint');
const HASH = book.codeOf('뜻이 같으면 같은 해시가 되게');
const KINDS = book.codeOf('어제와 견줘 세 가지로 나누기');
const n = (value) => Number(value).toLocaleString('en-US');
const SETUP = `CREATE SCHEMA feed; CREATE SCHEMA shop;
  CREATE MACRO normalize(x) AS nfc_normalize(x);
  CREATE MACRO to_json_string(x) AS CAST(to_json(x) AS VARCHAR);`;
const withDuck = async (work) => {
  const duck = await openDuck();
  try {
    await duck.run(SETUP);
    return await work(duck);
  } finally { duck.close(); }
};
const hashOf = (table) => HASH.replace('feed.products', table);
const text = (value) => (value === null ? 'NULL' : `'${value}'`);

export const T1 = () => withDuck(async (duck) => {
  const cases = [
    ['가격을 적는 법', '12000', '12000.00', ['셔츠', '12000', '가'], ['셔츠', '12000.00', '가']],
    ['이름 뒤의 빈칸', '셔츠', '셔츠와 빈칸', ['셔츠', '12000', '가'], ['셔츠 ', '12000', '가']],
    ['한글을 저장한 법', '셔츠', '셔츠(풀어 씀)', ['셔츠', '12000', '가'], ['셔츠'.normalize('NFD'), '12000', '가']],
    ['가격', '12000', '11000', ['셔츠', '12000', '가'], ['셔츠', '11000', '가']],
    ['이름과 가격', '셔츠1, 2000', '셔츠, 12000', ['셔츠1', '2000', '가'], ['셔츠', '12000', '가']],
    ['가격(브랜드는 NULL)', '1000', '2000', ['양말', '1000', null], ['양말', '2000', null]],
  ];
  const rows = [];
  for (const [what, before, after, one, two] of cases) {
    const make = (name, values) => duck.run(`CREATE OR REPLACE TABLE feed.${name} AS SELECT 1 AS product_id, ${text(values[0])} AS name, ${text(values[1])} AS price, CAST(${text(values[2])} AS VARCHAR) AS brand`);
    await make('a', one);
    await make('b', two);
    const plain = await duck.one('SELECT COUNT(*) AS n FROM feed.a JOIN feed.b USING (product_id) WHERE md5(a.name || a.price || a.brand) <> md5(b.name || b.price || b.brand)');
    const neat = await duck.one(`SELECT COUNT(*) AS n FROM (${hashOf('feed.a')}) a JOIN (${hashOf('feed.b')}) b USING (product_id) WHERE a.row_hash <> b.row_hash`);
    rows.push([what, before, after, Number(plain.n) ? '바뀜' : '같음', Number(neat.n) ? '바뀜' : '같음']);
  }
  return rows;
});

// 40만 상품. 받은 때는 모두, 재고는 9만, 가격을 적는 법은 12만, 정말 바뀐 가격은 1,200개
const FEED = `CREATE TABLE feed.yesterday AS SELECT i AS product_id, '상품 ' || i AS name, CAST(1000 + i % 500 * 100 AS VARCHAR) AS price, CASE WHEN i % 10 = 0 THEN NULL ELSE '브랜드 ' || i % 50 END AS brand, i % 100 AS stock, '2026-12-10 03:00' AS received_at FROM range(400000) t(i);
  CREATE TABLE feed.arrived AS SELECT product_id, name,
    CASE WHEN product_id < 1200 THEN CAST(CAST(price AS INT) + 500 AS VARCHAR) WHEN product_id >= 280000 THEN price || '.00' ELSE price END AS price,
    brand, CASE WHEN product_id BETWEEN 100000 AND 189999 THEN stock + 1 ELSE stock END AS stock, '2026-12-11 03:00' AS received_at FROM feed.yesterday;`;
export const T2 = () => withDuck(async (duck) => {
  await duck.run(FEED);
  const changed = async (columns) => {
    const of = (table) => `SELECT product_id, sha256(to_json_string([${columns.map((one) => `CAST(${one} AS VARCHAR)`).join(', ')}])) AS h FROM feed.${table}`;
    return (await duck.one(`SELECT COUNT(*) AS n FROM (${of('yesterday')}) a JOIN (${of('arrived')}) b USING (product_id) WHERE a.h <> b.h`)).n;
  };
  const all = ['name', 'price', 'brand', 'stock', 'received_at'];
  await duck.run(`CREATE TABLE shop.kept AS ${hashOf('feed.yesterday')}; CREATE TABLE feed.today AS ${hashOf('feed.arrived')}`);
  const kinds = await duck.rows(KINDS);
  if (kinds.some((row) => row.kind !== '바뀜')) throw new Error('새로 오거나 사라진 상품은 없어야 함');
  return [
    ['받은 열 모두', n(await changed(all))],
    ['받은 때를 뺌', n(await changed(all.slice(0, 4)))],
    ['재고도 뺌', n(await changed(all.slice(0, 3)))],
    ['적는 법까지 맞춤', n(kinds.length)],
  ];
});

export const kindsOf = (today, kept) => withDuck(async (duck) => {
  const values = (list) => list.map(([id, hash]) => `(${id}, '${hash}')`).join(', ');
  await duck.run(`CREATE TABLE feed.today AS SELECT * FROM (VALUES ${values(today)}) t(product_id, row_hash); CREATE TABLE shop.kept AS SELECT * FROM (VALUES ${values(kept)}) t(product_id, row_hash)`);
  return Object.fromEntries((await duck.rows(KINDS)).map((row) => [row.product_id, row.kind]));
});
