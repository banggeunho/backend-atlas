// 해시와 정렬이 메모리를 넘을 때의 임시 파일, 예상 행 수에 따라 바뀌는 조인 방법을 관찰한다.
import { writeFileSync } from 'node:fs';
import { start } from './server.mjs';
import { readSteps } from './steps.mjs';

const NAME = 'node-pg-joins';
const image = (version) => `postgres:${version}-trixie`;
const EXPLAIN = 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, SUMMARY OFF)';
const REVENUE = `SELECT sum(oi.quantity * oi.unit_price) FROM orders o JOIN order_item oi ON oi.order_id = o.id WHERE o.seller_id IN (1, 2) AND o.status <> 'cancelled'`;
const EXPORT = 'SELECT product_id, order_id, quantity, unit_price FROM order_item WHERE order_id > 800000 ORDER BY product_id, order_id';
const BRAND = 'SELECT sum(oi.quantity) FROM product p JOIN order_item oi ON oi.product_id = p.id WHERE p.brand_id = 7 AND p.category_id = 7';
const NESTED = 'SET enable_hashjoin = off; SET enable_mergejoin = off';
const HASH = 'SET enable_nestloop = off; SET enable_mergejoin = off';
const EXTENDED = 'CREATE STATISTICS product_brand_category (dependencies, mcv) ON brand_id, category_id FROM product';
// 기본 설정처럼 작업자를 둘까지 쓰게 한다. 다른 관찰은 서버 설정에서 병렬을 꺼 두었다.
const PARALLEL = 'SET max_parallel_workers_per_gather = 2';
const memory = (size) => `SET work_mem = '${size}'`;
let pg;

const load = (tables) => { pg.file('pg-common/schema.sql', { tables }); pg.file('pg-common/load.sql', { tables }); };
// 첫 실행에는 행을 확인하며 페이지를 정리하는 몫이 섞이므로 둘째 실행을 읽는다.
const explain = (query, setting = 'SELECT 1 WHERE false') => {
  const once = () => pg.sql(`${setting}; ${EXPLAIN} ${query}`);
  once();
  const plan = once();
  return { plan, steps: readSteps(plan) };
};
const bySize = (query, sizes) => Object.fromEntries(sizes.map((size) => [size, explain(query, memory(size))]));
const numbers = (query) => pg.sql(query).split('|').map(Number);

// log_temp_files는 파일을 지울 때 한 줄씩 남긴다. 조회 한 번이 남긴 줄만 고른다.
const loggedFiles = (query) => {
  const before = pg.log().length;
  pg.sql(`${EXPLAIN} ${query}`);
  return [...pg.log().slice(before).matchAll(/temporary file: path "[^"]+", size (\d+)/g)].map(([, size]) => Number(size));
};

const spills = () => {
  load('orders,order_item');
  pg.sql('CREATE INDEX orders_seller ON orders (seller_id, created_at, id); CREATE INDEX order_item_order ON order_item (order_id); VACUUM ANALYZE');
  const joined = (columns) => `SELECT ${columns} FROM orders o LEFT JOIN order_item oi ON oi.order_id = o.id WHERE o.seller_id = 2 ORDER BY o.total_amount DESC, o.id`;
  const [listItems] = numbers('SELECT count(*) FROM (SELECT id FROM orders WHERE seller_id = 2 ORDER BY created_at DESC, id DESC LIMIT 20) o JOIN order_item oi ON oi.order_id = o.id');
  const result = {
    hash: bySize(REVENUE, ['4MB', '8MB', '16MB', '64MB']),
    hashWide: bySize(REVENUE.replace(/SELECT .*? FROM/, 'SELECT o.*, oi.* FROM'), ['4MB', '16MB', '64MB']),
    hashSurprised: explain(REVENUE.replace('o.seller_id IN', 'o.seller_id + 0 IN'), HASH),
    sort: bySize(EXPORT, ['4MB', '16MB', '32MB']),
    ordersOnly: bySize('SELECT * FROM orders WHERE seller_id = 2 ORDER BY total_amount DESC, id', ['4MB', '16MB']),
    ordersJoined: bySize(joined('o.*, oi.*'), ['4MB', '16MB']),
    ordersNarrow: bySize(joined('o.id, o.created_at, o.total_amount, oi.product_id, oi.quantity'), ['4MB', '16MB']),
    parallel: {
      hash: explain(REVENUE, PARALLEL),
      wide: explain(REVENUE.replace(/SELECT .*? FROM/, 'SELECT o.*, oi.* FROM'), PARALLEL),
      sort: explain(EXPORT, PARALLEL),
    },
    logged: { hash: loggedFiles(REVENUE), sort: loggedFiles(EXPORT) },
    listItems,
  };
  pg.sql('DROP TABLE orders; DROP INDEX order_item_order');
  return result;
};

const brandTables = () => {
  load(pg.sql(`SELECT to_regclass('order_item') IS NULL`) === 't' ? 'product,order_item' : 'product');
  pg.sql('CREATE INDEX product_brand ON product (brand_id); CREATE INDEX order_item_product ON order_item (product_id); VACUUM ANALYZE');
};
// 주문 항목의 접근이 테이블과 인덱스 가운데 어디에서 나왔는지는 실행 계획에 없어 누적 통계의 차이로 나눈다.
const itemAccesses = () => numbers(`SELECT heap_blks_hit + heap_blks_read, idx_blks_hit + idx_blks_read FROM pg_statio_user_tables WHERE relname = 'order_item'`);
const touched = (setting) => {
  const before = itemAccesses();
  pg.sql(`${setting}; ${EXPLAIN} ${BRAND}`);
  const [table, index] = itemAccesses().map((count, i) => count - before[i]);
  return { table, index };
};
const estimates = () => ({
  chosen: Array.from({ length: 5 }, () => {
    pg.sql('ANALYZE product; ANALYZE order_item');
    const steps = readSteps(pg.sql(`${EXPLAIN} ${BRAND}`));
    return { method: steps[1].name, expected: steps.find(({ on }) => on === 'product').expected };
  }),
  picked: explain(BRAND), cheapRandom: explain(BRAND, 'SET random_page_cost = 1.1'), nested: explain(BRAND, NESTED), hash: explain(BRAND, HASH),
});
const methods = () => {
  brandTables();
  const wrong = estimates();
  pg.sql(EXTENDED);
  const right = estimates();
  const [itemPages] = numbers('SELECT count(DISTINCT (oi.ctid::text::point)[0]) FROM product p JOIN order_item oi ON oi.product_id = p.id WHERE p.brand_id = 7 AND p.category_id = 7');
  const recent = 'oi.id > 1960000';
  const joinFirst = explain(`SELECT p.id, p.name, sum(oi.quantity) AS sold FROM order_item oi JOIN product p ON p.id = oi.product_id WHERE ${recent} GROUP BY p.id ORDER BY sold DESC, p.id LIMIT 20`);
  const reduceFirst = explain(`SELECT p.id, p.name, t.sold FROM (SELECT product_id, sum(quantity) AS sold FROM order_item oi WHERE ${recent} GROUP BY product_id ORDER BY sold DESC, product_id LIMIT 20) t JOIN product p ON p.id = t.product_id ORDER BY t.sold DESC, p.id`);
  const byProduct = 'SELECT product_id, sum(quantity) FROM order_item GROUP BY product_id';
  const groupIndexed = explain(byProduct);
  pg.sql('DROP INDEX order_item_product');
  const group = bySize(byProduct, ['4MB', '64MB']);
  return { wrong, right, itemPages, joinFirst, reduceFirst, groupIndexed, group };
};
// 공유 버퍼가 테이블보다 훨씬 작으면 밀려난 페이지를 다시 가져온다.
const smallBuffers = () => {
  brandTables();
  return { nested: explain(BRAND, NESTED), hash: explain(BRAND, HASH), touched: { nested: touched(NESTED), hash: touched(HASH) } };
};
const bothEstimates = () => {
  const small = smallBuffers();
  const wrong = estimates();
  pg.sql(EXTENDED);
  return { ...small, wrong, right: estimates() };
};

const on = (version, settings, observe) => {
  pg = start(NAME, image(version), settings);
  try {
    pg.ready();
    const observed = observe();
    return { ...observed, peakMiB: Math.round(pg.peak() / 1024 ** 2) };
  } finally {
    pg.stop();
  }
};

const main = on('19.0', { log_temp_files: 0 }, () => ({ ...spills(), ...methods() }));
const small = on('19.0', { shared_buffers: '16MB' }, smallBuffers);
const older = { ...on('18.7', { shared_buffers: '16MB' }, bothEstimates), spills: on('18.7', { log_temp_files: 0 }, spills) };
const result = { ...main, small, older };
writeFileSync(new URL('observed.json', import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
console.log('끝');
