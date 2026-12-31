// 두 컬럼 순서로 같은 목록을 읽고 실행 계획과 버퍼 접근 횟수를 observed.json에 남긴다.
import { writeFileSync } from 'node:fs';
import { readPlan } from './plan.mjs';
import { observedFile, parallel, start } from './postgres.mjs';
import { after, afterWithBound, afterWithOr, everyone, list, mixed, month, oneHour, pending, splitTies } from './queries.mjs';

const EXPLAIN = 'EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, TIMING OFF, SUMMARY OFF)';
const SELLERS = { tiny: 3000, small: 1500, one: 4, large: 2, largest: 1 };
const pg = start('node-pg-index-order', 'postgres:19.0-trixie');

// 상태를 바꾸지 않는 조회라 첫 실행을 버리고 둘째 실행을 읽는다.
const explain = (query, before = '') => {
  const twice = `${EXPLAIN} ${query};\n`;
  const plan = pg.sql(`${before}\n${twice}\\echo ===\n${twice}`).split('===\n')[1].split('\nPlanning:')[0];
  return { ...readPlan(plan), plan };
};
// 연결을 새로 열어 한 번만 실행한 값
const firstRun = (query) => readPlan(pg.sql(`${EXPLAIN} ${query};`).split('\nPlanning:')[0]).buffers;
// 실행 계획은 인덱스와 테이블의 접근을 합쳐 보이므로 누적 통계로 나눠 센다.
const VISITS = `SELECT t.heap_blks_hit + t.heap_blks_read, i.idx_blks_hit + i.idx_blks_read
  FROM pg_statio_user_tables t JOIN pg_statio_user_indexes i USING (relid) WHERE i.indexrelname = 'orders_list'`;
const visits = (query) => {
  const count = () => pg.sql(VISITS).split('|').map(Number);
  const spent = (repeat) => {
    const before = count();
    pg.sql(`${`${query};\n`.repeat(repeat)}SELECT pg_stat_force_next_flush();`);
    return count().map((value, i) => value - before[i]);
  };
  // 연결을 연 뒤 처음에만 드는 몫을 빼려고 두 번 실행한 값에서 한 번 실행한 값을 뺀다.
  const [once, twice] = [spent(1), spent(2)];
  const [table, inIndex] = twice.map((value, i) => value - once[i]);
  return { table, index: inIndex };
};
// 접근 횟수로는 어느 페이지였는지 모른다. 공유 버퍼를 비우고 조회한 뒤 들어온 인덱스 페이지를 종류별로 센다.
const indexPages = (query) => {
  const [leaves, upper] = pg.sql(`SELECT pg_buffercache_evict_all() \\g /dev/null
    ${query} \\g /dev/null
    WITH loaded AS MATERIALIZED (SELECT relblocknumber AS page FROM pg_buffercache
      WHERE relfilenode = pg_relation_filenode('orders_list') AND relforknumber = 0 AND relblocknumber > 0)
    SELECT count(*) FILTER (WHERE type = 'l'), count(*) FILTER (WHERE type <> 'l') FROM loaded, bt_page_stats('orders_list', page);`).split('|').map(Number);
  return { leaves, upper };
};
const perSeller = (query) => Object.fromEntries(Object.entries(SELLERS).map(([name, id]) => [name, explain(query(id))]));
// ANALYZE의 표본은 매번 다르다. 다섯 번 다시 만들어도 같은 만큼 읽는지 확인한다.
const steady = (query) => {
  const plans = Array.from({ length: 5 }, () => explain(query, 'ANALYZE orders;'));
  if (!parallel && new Set(plans.map((p) => p.buffers)).size > 1) throw new Error(`계획이 흔들림: ${plans.map((p) => p.buffers)}`);
  return plans[0];
};
const index = (definition) => pg.sql(`DROP INDEX IF EXISTS orders_list; CREATE INDEX orders_list ON orders ${definition}; ANALYZE orders;`);
const shape = (name) => {
  const [level, leaves] = pg.sql(`SELECT tree_level, leaf_pages FROM pgstatindex('${name}')`).split('|').map(Number);
  return { height: level + 1, leaves };
};
const pages = (name) => Number(pg.sql(`SELECT pg_relation_size('${name}') / 8192`));
const lastSeen = (seller, offset) => {
  const [id, at] = pg.sql(`${list(seller, offset - 1).replace('LIMIT 20', 'LIMIT 1')}`).split('|');
  return { id, at };
};

const measure = () => {
  pg.ready();
  pg.file('pg-common/schema.sql', { tables: 'orders' });
  pg.file('pg-common/load.sql', { tables: 'orders' });
  pg.file('pg-index-order/prepare.sql');
  pg.sql('CREATE EXTENSION pgstattuple; CREATE EXTENSION pageinspect; CREATE EXTENSION pg_buffercache');
  const orders = Object.fromEntries(Object.entries(SELLERS).map(([name, id]) => [name, Number(pg.sql(`SELECT count(*) FROM orders WHERE seller_id = ${id}`))]));
  const result = { orders, busy: Number(pg.sql('SELECT count(*) FROM orders WHERE seller_id = 3')), table: pages('orders') };

  index('(created_at, id)');
  result.timeOnly = { pages: pages('orders_list'), first: perSeller(list) };
  index('(created_at, seller_id, id)');
  result.timeFirst = { pages: pages('orders_list'), ...shape('orders_list'), first: perSeller(list), month: perSeller(month),
    firstRun: firstRun(list(SELLERS.small)), visits: { tiny: visits(list(SELLERS.tiny)), small: visits(list(SELLERS.small)) },
    everyone: explain(everyone), indexPages: { tiny: indexPages(list(SELLERS.tiny)), small: indexPages(list(SELLERS.small)) } };
  index('(seller_id, created_at, id)');
  const seen = lastSeen(2, 100_000);
  const forced = 'SET enable_seqscan = off; SET enable_bitmapscan = off;';
  result.sellerFirst = {
    pages: pages('orders_list'), ...shape('orders_list'), first: perSeller(list), month: perSeller(month),
    visits: { small: visits(list(SELLERS.small)) }, indexPages: { small: indexPages(list(SELLERS.small)) },
    splitTies: Number(pg.sql(splitTies(2))), offset1000: explain(list(2, 1000)), offset100000: explain(list(2, 100_000)),
    offset100000Forced: explain(list(2, 100_000), forced),
    seen, after: explain(after(2, seen)), afterWithOr: explain(afterWithOr(2, seen)), afterWithOrBound: explain(afterWithBound(2, seen)),
    sameRows: pg.sql(list(2, 100_000)) === pg.sql(after(2, seen)),
    pending: steady(pending(3)), mixed: explain(mixed(2)),
  };
  pg.sql(`CREATE INDEX orders_pending ON orders (seller_id, created_at, id) WHERE status = 'pending'; ANALYZE orders;`);
  result.partial = { pages: pages('orders_pending'), first: steady(pending(3)) };
  pg.sql('DROP INDEX orders_pending');
  index('(status, created_at, id)');
  result.skipScan = explain(oneHour);
  return { ...result, peakMiB: Math.round(pg.peak() / 1024 ** 2) };
};

try {
  const result = measure();
  writeFileSync(new URL(observedFile, import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result, (key, value) => (key === 'plan' ? undefined : value)));
} finally {
  pg.stop();
}
