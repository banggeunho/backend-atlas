// 같은 집계에서 고른 계획과 강제한 계획, 저장 순서, visibility map의 상태를 견준다.
import { writeFileSync } from 'node:fs';
import { readPlan } from '../pg-index-order/plan.mjs';
import { observedFile, start } from '../pg-index-order/postgres.mjs';

const EXPLAIN = 'EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, SUMMARY OFF)';
const SELLERS = [1, 2, 3, 4, 5, 6, 7];
const SMALL = 'seller_id >= 1000';
const NO_SEQ = 'SET enable_seqscan = off;';
const NO_BITMAP = 'SET enable_bitmapscan = off;';
const QUARTER = 'seller_id BETWEEN 1000 AND 1474';
const SSD = 'SET random_page_cost = 1.1;';
const FORCED = { seq: `SET enable_indexscan = off; ${NO_BITMAP}`, index: `${NO_SEQ} ${NO_BITMAP}`, bitmap: `${NO_SEQ} SET enable_indexscan = off;` };

const observe = (plan) => ({
  ...readPlan(plan),
  cost: Number(plan.match(/cost=[\d.]+\.\.([\d.]+)/)[1]),
  expected: Number(plan.slice(plan.search(/(Seq|Index|Bitmap Heap)[A-Za-z ]* Scan/)).match(/rows=(\d+)/)[1]),
  heapFetches: Number(plan.match(/Heap Fetches: (\d+)/)?.[1] ?? 0),
  plan,
});

const times = (count, work) => Array.from({ length: count }, work);

const table = (pg, { orderBy, fillfactor } = {}) => {
  pg.sql('DROP TABLE IF EXISTS orders');
  pg.file('pg-common/schema.sql', { tables: 'orders' });
  if (fillfactor) pg.sql(`ALTER TABLE orders SET (fillfactor = ${fillfactor})`);
  pg.file('pg-common/load.sql', { tables: 'orders', ...(orderBy && { orders_by: orderBy }) });
  pg.sql('CREATE INDEX orders_seller_created ON orders (seller_id, created_at, id)');
};
const tools = (pg) => {
  const explain = (query, set = '') => observe(pg.sql(`${set} ${EXPLAIN} ${query};`).split('\nPlanning:')[0]);
  const sumOf = (where) => `SELECT sum(total_amount) FROM orders WHERE ${where}`;
  const sum = (where, set) => explain(sumOf(where), set);
  const cheap = (where, set = '') => pg.sql(`${set} EXPLAIN ${sumOf(where)};`);
  const chosen = (where, set) => cheap(where, set).match(/(Seq|Index|Bitmap Heap) Scan/)[0];
  const cost = (where, set) => Number(cheap(where, set).match(/cost=[\d.]+\.\.([\d.]+)/)[1]);
  const upTo = (last) => `seller_id BETWEEN 1000 AND ${last}`;
  // 작은 판매자를 이어 붙여 Seq Scan으로 바뀌는 첫 판매자를 찾는다.
  const firstSeq = (set, low = 1000, high = 1999) => {
    if (low === high) return low;
    const middle = Math.floor((low + high) / 2);
    return chosen(upTo(middle), set) === 'Seq Scan' ? firstSeq(set, low, middle) : firstSeq(set, middle + 1, high);
  };
  const turnsAt = (set) => Number(pg.sql(`SELECT avg((${upTo(firstSeq(set))})::int) FROM orders`));
  return { explain, sumOf, sum, cheap, chosen, cost, turnsAt };
};

const stored = (pg, orderBy) => {
  table(pg, { orderBy });
  pg.sql('VACUUM ANALYZE orders');
  const { explain, sum } = tools(pg);
  const [pages, rows] = pg.sql(`SELECT relpages, reltuples::bigint FROM pg_class WHERE relname = 'orders'`).split('|').map(Number);
  return {
    pages, rows,
    sellers: SELLERS.map((id) => sum(`seller_id = ${id}`)),
    count: explain('SELECT count(*) FROM orders WHERE seller_id = 1'),
    small: { rows: Number(pg.sql(`SELECT count(*) FROM orders WHERE ${SMALL}`)), chosen: sum(SMALL), ...Object.fromEntries(Object.entries(FORCED).map(([k, set]) => [k, sum(SMALL, set)])) },
  };
};

// ANALYZE의 표본에 따라 움직이는 값은 되풀이해 범위를 남긴다.
const sampled = (pg) => {
  const { cheap, chosen, cost, turnsAt } = tools(pg);
  return times(10, (_, i) => {
    pg.sql('ANALYZE orders');
    return {
      chosen: chosen(SMALL),
      expected: Number(cheap(SMALL).match(/Seq Scan.*rows=(\d+)/)[1]),
      cost: Object.fromEntries(Object.entries(FORCED).map(([k, set]) => [k, cost(SMALL, set)])),
      correlation: Number(pg.sql(`SELECT correlation FROM pg_stats WHERE tablename = 'orders' AND attname = 'seller_id'`)),
      ...(i < 5 && { turns: { all: turnsAt(''), withoutBitmap: turnsAt(NO_BITMAP) } }),
    };
  });
};

// 실행 계획은 인덱스와 테이블의 접근을 합쳐 보이므로 누적 통계로 나눠 센다.
const tableVisits = (pg, query, set) => {
  const count = () => Number(pg.sql(`SELECT heap_blks_hit + heap_blks_read FROM pg_statio_user_tables WHERE relname = 'orders'`));
  const before = count();
  pg.sql(`${set} ${query}; SELECT pg_stat_force_next_flush();`);
  return count() - before;
};

const searchByNumber = (pg) => {
  const { explain } = tools(pg);
  pg.sql('CREATE UNIQUE INDEX orders_no ON orders (order_no)');
  const orderNo = pg.sql('SELECT order_no FROM orders WHERE id = 500000');
  const find = (what, column, value) => `SELECT ${what} FROM orders WHERE ${column} = '${value}'`;
  const lowered = ['lower(order_no)', orderNo.toLowerCase()];
  const queries = { plain: [find('id', 'order_no', orderNo)], lower: [find('id', ...lowered)], lowerNoSeq: [find('id', ...lowered), NO_SEQ], lowerCountNoSeq: [find('count(*)', ...lowered), NO_SEQ] };
  const answer = ([query, set = '']) => pg.sql(`${set} ${query};`);
  const read = (entry) => ({ ...explain(...entry), answer: answer(entry) });
  const before = Object.fromEntries(Object.entries(queries).map(([name, entry]) => [name, read(entry)]));
  pg.sql('CREATE INDEX orders_no_lower ON orders (lower(order_no)); ANALYZE orders');
  const indexed = read(queries.lower);
  pg.sql('DROP INDEX orders_no, orders_no_lower');
  return { ...before, indexed };
};

// 공유 버퍼를 비우고 테이블을 한 번 훑은 뒤 남은 장 수
const scanLeaves = (pg) => {
  pg.sql('CREATE EXTENSION IF NOT EXISTS pg_buffercache; CHECKPOINT');
  pg.sql(`SELECT pg_buffercache_evict_all(); ${FORCED.seq} SELECT sum(total_amount) FROM orders;`);
  return Number(pg.sql(`SELECT count(*) FROM pg_buffercache WHERE relfilenode = pg_relation_filenode('orders') AND relforknumber = 0`));
};

const scattered = (pg) => {
  const result = stored(pg);
  const { sum, sumOf } = tools(pg);
  const ssd = { small: sum(SMALL, SSD), quarter: sum(QUARTER, SSD), quarterSmallCache: sum(QUARTER, `${SSD} SET effective_cache_size = '128MB';`), quarterDefault: sum(QUARTER), share: Number(pg.sql(`SELECT avg((${QUARTER})::int) FROM orders`)) };
  const visits = tableVisits(pg, sumOf(SMALL), FORCED.index);
  const expression = searchByNumber(pg);
  const samples = sampled(pg);
  const leftAfterScan = scanLeaves(pg);
  pg.sql('CREATE INDEX orders_covering ON orders (seller_id) INCLUDE (total_amount)');
  pg.sql('VACUUM ANALYZE orders');
  return { ...result, ssd, visits, expression, samples, leftAfterScan, covering: { one: sum('seller_id = 1'), small: sum(SMALL) } };
};

const COUNT = 'SELECT count(*) FROM orders WHERE seller_id = 1';
const VACUUM = 'VACUUM orders';
const CHANGE = 'UPDATE orders SET total_amount = total_amount + 1 WHERE id % 20 = 0';
const STATES = { loaded: [], vacuumed: [VACUUM], updated: [VACUUM, CHANGE], again: [VACUUM, CHANGE, VACUUM] };

// 앞선 조회가 다음 상태를 바꾸지 않게 상태마다 테이블을 새로 만들고, 조회 직전에 똑같이 체크포인트를 한다.
const twice = (pg, work, options) => {
  table(pg, options);
  pg.sql('ANALYZE orders');
  const size = () => Number(pg.sql(`SELECT pg_relation_size('orders') / 8192`));
  const original = size();
  work.forEach((statement) => pg.sql(statement));
  pg.sql('CHECKPOINT');
  const { explain } = tools(pg);
  const visible = () => {
    const [before, added] = pg.sql(`SELECT count(*) FILTER (WHERE blkno < ${original}), count(*) FILTER (WHERE blkno >= ${original})
      FROM pg_visibility_map('orders') WHERE all_visible`).split('|').map(Number);
    return { original: before, added };
  };
  const [before, first, between, second] = [visible(), explain(COUNT, FORCED.index), visible(), explain(COUNT, FORCED.index)];
  return { original, pages: size(), before, first, between, second, after: visible() };
};
const visibility = (pg) => {
  pg.sql('CREATE EXTENSION IF NOT EXISTS pg_visibility');
  return {
    ...Object.fromEntries(Object.entries(STATES).map(([name, work]) => [name, twice(pg, work)])),
    samePage: twice(pg, STATES.updated, { fillfactor: 90 }),
  };
};

const within = (image, work) => {
  const pg = start('node-pg-scan-choice', image);
  try {
    pg.ready();
    const result = work(pg);
    return { ...result, peakMiB: Math.round(pg.peak() / 1024 ** 2) };
  } finally {
    pg.stop();
  }
};

const v19 = within('postgres:19.0-trixie', (pg) => ({ apart: scattered(pg), together: stored(pg, 'seller'), visibility: visibility(pg) }));
const v18 = within('postgres:18.7-trixie', (pg) => ({ apart: { ...stored(pg), leftAfterScan: scanLeaves(pg) }, visibility: visibility(pg) }));
writeFileSync(new URL(observedFile, import.meta.url), `${JSON.stringify({ v19, v18 }, null, 2)}\n`);
console.log('끝');
