// 옮긴 직후와 ANALYZE 뒤, 확장 통계의 앞뒤에서 예상 행과 실제 행을 견준다.
import { writeFileSync } from 'node:fs';
import { readPlan } from '../pg-index-order/plan.mjs';
import { observedFile, start } from '../pg-index-order/postgres.mjs';
import { steps } from './estimate.mjs';

const EXPLAIN = 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, SUMMARY OFF)';
const REVENUE = `SELECT sum(oi.quantity * oi.unit_price) FROM orders o JOIN order_item oi ON oi.order_id = o.id WHERE o.seller_id = 8`;
const ONE_TABLE = 'SELECT sum(total_amount) FROM orders WHERE seller_id = 8';
const pg = start('node-pg-statistics', 'postgres:19.0-trixie');

const explainOnce = (query) => pg.sql(`${EXPLAIN} ${query};`).split('\nPlanning:')[0];
// 첫 실행에는 새 행을 확인하며 인덱스를 정리하는 몫이 섞이므로 둘째 실행을 읽는다.
const explain = (query) => {
  const first = readPlan(explainOnce(query)).buffers;
  const plan = explainOnce(query);
  return { first, buffers: readPlan(plan).buffers, steps: steps(plan), plan };
};
const repeat = (times, before, measureOnce) => Array.from({ length: times }, () => { pg.sql(before); return measureOnce(); });
const expected = (where) => Number(pg.sql(`EXPLAIN SELECT * FROM product WHERE ${where}`).match(/rows=(\d+)/)[1]);
const count = (table, where) => Number(pg.sql(`SELECT count(*) FROM ${table} WHERE ${where}`));
// 접근 횟수는 같은 페이지를 여러 번 세므로 서로 다른 테이블 페이지를 따로 센다.
const pages = (table, where) => Number(pg.sql(`SELECT count(DISTINCT (ctid::text::point)[0]) FROM ${table} WHERE ${where}`));
const sellerStats = () => {
  const [distinct, values, shares] = pg.sql(`SELECT n_distinct, array_to_json(most_common_vals::text::int[]), array_to_json(most_common_freqs)
    FROM pg_stats WHERE tablename = 'orders' AND attname = 'seller_id'`).split('|');
  return { distinct: Number(distinct), values: JSON.parse(values), shares: JSON.parse(shares) };
};

// 실행 계획은 인덱스와 테이블의 접근을 합쳐 보이므로 주문 항목의 것을 누적 통계로 나눠 센다.
const itemVisits = () => {
  const total = () => pg.sql(`SELECT heap_blks_hit + heap_blks_read, idx_blks_hit + idx_blks_read FROM pg_statio_user_tables WHERE relname = 'order_item'`).split('|').map(Number);
  const spent = (times) => {
    const start = total();
    pg.sql(`${`${REVENUE};\n`.repeat(times)}SELECT pg_stat_force_next_flush();`);
    return total().map((value, i) => value - start[i]);
  };
  // 연결을 연 뒤 처음에만 드는 몫을 뺀다.
  const [once, twice] = [spent(1), spent(2)];
  return { table: twice[0] - once[0], index: twice[1] - once[1] };
};

const movedSeller = () => {
  pg.file('pg-common/schema.sql', { tables: 'orders,order_item' });
  pg.file('pg-common/load.sql', { tables: 'orders,order_item' });
  pg.sql('CREATE INDEX orders_seller ON orders (seller_id, created_at, id); CREATE INDEX order_item_order ON order_item (order_id);');
  pg.sql('VACUUM ANALYZE');
  const before = { stats: sellerStats(), revenue: explain(REVENUE) };
  pg.file('pg-statistics/move-seller.sql');
  // 다른 조회가 visibility map에 표시를 남기기 전에 매출 합계부터 실행한다.
  const revenue = explain(REVENUE);
  const moved = { revenue, visits: itemVisits(), rows: count('orders', 'seller_id = 8'), items: count('order_item', 'order_id > 1000000'), itemPages: pages('order_item', 'order_id > 1000000'), allItemPages: pages('order_item', 'true'), oneTable: explain(ONE_TABLE) };
  const after = repeat(5, 'ANALYZE orders; ANALYZE order_item', () => ({ revenue: explain(REVENUE), oneTable: explain(ONE_TABLE), stats: sellerStats() }));
  pg.sql('DROP TABLE orders, order_item');
  return { before, moved, after };
};

const both = 'brand_id = 7 AND category_id = 7';
const none = 'brand_id = 7 AND category_id = 8';
const estimates = () => ({ brand: expected('brand_id = 7'), category: expected('category_id = 7'), both: expected(both), none: expected(none) });
const togetherColumns = () => {
  pg.file('pg-common/schema.sql', { tables: 'product' });
  pg.file('pg-common/load.sql', { tables: 'product' });
  const actual = { brand: count('product', 'brand_id = 7'), category: count('product', 'category_id = 7'), both: count('product', both), none: count('product', none) };
  const separate = repeat(5, 'ANALYZE product', estimates);
  const largerSample = repeat(3, 'SET default_statistics_target = 1000; ANALYZE product', estimates);
  pg.sql('CREATE STATISTICS product_brand_category (dependencies) ON brand_id, category_id FROM product');
  const dependencies = repeat(5, 'ANALYZE product', estimates);
  pg.sql('DROP STATISTICS product_brand_category; CREATE STATISTICS product_brand_category (mcv) ON brand_id, category_id FROM product');
  const mcv = repeat(5, 'ANALYZE product', estimates);
  pg.sql('DROP STATISTICS product_brand_category; CREATE STATISTICS product_brand_category (dependencies, mcv) ON brand_id, category_id FROM product');
  const kindsTogether = repeat(5, 'ANALYZE product', estimates);
  pg.sql('DROP TABLE product');
  return { actual, separate, largerSample, dependencies, mcv, kindsTogether };
};

const DAY = { cast: `created_at::date = '2026-02-12'`, range: `created_at >= '2026-02-12' AND created_at < '2026-02-13'` };
const oneDay = () => {
  pg.sql('CREATE INDEX orders_created ON orders (created_at); ANALYZE orders');
  const read = (where) => {
    const plan = pg.sql(`EXPLAIN SELECT * FROM orders WHERE ${where}`);
    return { expected: Number(plan.match(/rows=(\d+)/)[1]), usesIndex: plan.includes('Index Cond') };
  };
  return { actual: count('orders', DAY.range), cast: read(DAY.cast), range: read(DAY.range) };
};

const PREPARE = `PREPARE by_status (text) AS SELECT count(*), sum(total_amount) FROM orders WHERE status = $1;`;
const prepared = () => {
  pg.file('pg-common/schema.sql', { tables: 'orders' });
  pg.file('pg-common/load.sql', { tables: 'orders' });
  pg.sql(`CREATE INDEX orders_pending ON orders (created_at) WHERE status = 'pending'`);
  pg.sql('VACUUM ANALYZE orders');
  const execute = `${EXPLAIN} EXECUTE by_status ('pending');`;
  const plans = pg.sql(`${PREPARE}\n${`${execute}\n\\echo ===\n`.repeat(7)}SELECT generic_plans, custom_plans FROM pg_prepared_statements;`).split('===\n');
  const pick = (plan) => ({ buffers: readPlan(plan).buffers, ...steps(plan).find((s) => s.on === 'orders') });
  const generic = pg.sql(`SET plan_cache_mode = force_generic_plan; ${PREPARE} ${execute}`);
  return { counts: plans.pop(), custom: plans.map(pick), generic: pick(generic) };
};

try {
  pg.ready();
  const result = { ...movedSeller(), together: togetherColumns(), prepared: prepared(), oneDay: oneDay(), peakMiB: 0 };
  result.peakMiB = Math.round(pg.peak() / 1024 ** 2);
  writeFileSync(new URL(observedFile, import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
  console.log('끝');
} finally {
  pg.stop();
}
