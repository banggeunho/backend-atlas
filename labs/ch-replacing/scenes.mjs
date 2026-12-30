// 상품 1,000개를 넣고 300개의 가격을 고친다. 고친 것도 새 줄이다. 읽는 방법마다 답을 견준다.
import { n } from '../ch-common/events.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('clickhouse/05-replacing');
const TABLE = book.codeOf('번호가 같으면 가장 새것만 남기는 표');
const COUNT = 'SELECT count() AS c, sum(price) AS total FROM ';
const FIRST = "SELECT number, 1 + number % 5, 1000, toDateTime('2026-12-01 00:00:00'), 0 FROM numbers(1000)";
const CHANGED = "SELECT number, 1 + number % 5, 1500, toDateTime('2026-12-10 00:00:00'), 0 FROM numbers(300)";
const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error(`원고에 없는 조각: ${from}`);
  return text.replace(from, to);
};
const fresh = async (ch, sql = TABLE, inserts = [FIRST, CHANGED]) => {
  await ch.run('DROP TABLE IF EXISTS products SYNC');
  await ch.run(sql);
  await ch.run('SYSTEM STOP MERGES products');
  for (const one of inserts) await ch.run(`INSERT INTO products ${one}`);
};
const answer = async (ch, sql) => {
  const got = await ch.one(sql);
  return [n(got.c), n(got.total)];
};

export const T1 = async (ch) => {
  await fresh(ch);
  const pick = book.codeOf('읽을 때 가장 새것을 고르기').replace(/;?\s*$/, '');
  const rows = [
    ['그냥 셈', ...await answer(ch, `${COUNT}products`)],
    ['FINAL', ...await answer(ch, `${COUNT}products FINAL`)],
    ['번호마다 가장 새것을 고름', ...await answer(ch, `SELECT count() AS c, sum(price) AS total FROM (${pick})`)],
  ];
  await ch.run('SYSTEM START MERGES products');
  await ch.run('OPTIMIZE TABLE products FINAL');
  rows.push(['모두 합친 뒤 그냥 셈', ...await answer(ch, `${COUNT}products`)]);
  return rows;
};

const LATE_OLD = "SELECT number, 1 + number % 5, 900, toDateTime('2026-12-05 00:00:00'), 0 FROM numbers(300)";
export const T2 = async (ch) => {
  const cases = [
    ['위의 표 그대로', TABLE, [FIRST, CHANGED]],
    ['정렬에 고친 때를 넣음', swap(TABLE, 'ORDER BY product_id', 'ORDER BY (product_id, updated_at)'), [FIRST, CHANGED]],
    ['버전 컬럼이 없고, 옛 값이 늦게 옴', swap(TABLE, 'ReplacingMergeTree(\n  updated_at, is_deleted)', 'ReplacingMergeTree'), [FIRST, CHANGED, LATE_OLD]],
    ['버전 컬럼이 있고, 옛 값이 늦게 옴', TABLE, [FIRST, CHANGED, LATE_OLD]],
    ['정렬에 판매자만 적음', swap(TABLE, 'ORDER BY product_id', 'ORDER BY seller_id'), [FIRST, CHANGED]],
  ];
  const rows = [];
  for (const [label, sql, inserts] of cases) {
    await fresh(ch, sql, inserts);
    rows.push([label, ...await answer(ch, `${COUNT}products FINAL`)]);
  }
  return rows;
};
/** 지운 표시를 넣으면 FINAL에서 빠지고, 늦게 온 옛 값에도 되살아나지 않는다 */
export const removed = async (ch) => {
  await fresh(ch, TABLE, [FIRST, "SELECT 7, 1, 0, toDateTime('2026-12-11 00:00:00'), 1", "SELECT 7, 1, 900, toDateTime('2026-12-05 00:00:00'), 0"]);
  return (await ch.one('SELECT count() AS c FROM products FINAL WHERE product_id = 7')).c;
};
/** 달을 고친 때로 나누면 서로 다른 칸에 들어가 합쳐도 두 줄이 남는다 */
export const acrossPartitions = async (ch) => {
  await ch.run('DROP TABLE IF EXISTS products SYNC');
  await ch.run(swap(TABLE, 'ORDER BY product_id', 'PARTITION BY toYYYYMM(updated_at)\nORDER BY product_id'));
  await ch.run("INSERT INTO products SELECT 1, 1, 1000, toDateTime('2026-11-30 00:00:00'), 0");
  await ch.run("INSERT INTO products SELECT 1, 1, 1500, toDateTime('2026-12-01 00:00:00'), 0");
  await ch.run('OPTIMIZE TABLE products FINAL');
  return [(await ch.one('SELECT count() AS c FROM products')).c, (await ch.one('SELECT count() AS c FROM products FINAL')).c, (await ch.one('SELECT count() AS c FROM products FINAL SETTINGS do_not_merge_across_partitions_select_final = 1')).c];
};
/** 고친 때가 같은 줄이 둘이면 FINAL은 나중에 넣은 것을 남긴다. argMax는 NULL을 건너뛴다 */
export const ties = async (ch) => {
  await fresh(ch, TABLE, ["SELECT 1, 1, 1000, toDateTime('2026-12-01 00:00:00'), 0", "SELECT 1, 1, 1500, toDateTime('2026-12-01 00:00:00'), 0"]);
  const { price } = await ch.one('SELECT price FROM products FINAL');
  const { kept } = await ch.one("SELECT argMax(v, t) AS kept FROM values('v Nullable(UInt32), t UInt32', (1000, 1), (NULL, 2))");
  return [price, kept];
};
