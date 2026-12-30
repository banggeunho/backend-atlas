// 같은 기록 300만 줄을 PostgreSQL과 ClickHouse에 차례로 넣고 같은 물음에 읽은 양을 견준다. 둘을 동시에 띄우지 않는다.
import { execFileSync } from 'node:child_process';
import { startServer } from '../pg-common/pg.mjs';
import { startClickhouse } from '../ch-common/lab.mjs';

const ROWS = 3_000_000;
const QUESTIONS = {
  one: 'SELECT * FROM events WHERE id = 1234567',
  kind: 'SELECT event, count(*) FROM events GROUP BY event',
  seller: 'SELECT seller_id, count(*) FROM events GROUP BY seller_id',
  wide: 'SELECT max(id), max(at), max(seller_id), max(visitor_id), max(event), max(page) FROM events',
};
const size = (bytes) => (bytes < 1e6 ? `${(bytes / 1e3).toFixed(0)}KB` : `${(bytes / 1e6).toFixed(0)}MB`);

const inPostgres = async () => {
  const server = await startServer({ name: `node-ch-overview-pg-${process.pid}` });
  const psql = (sql) => execFileSync('docker', ['exec', server.name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', timeout: 240_000 });
  try {
    psql(`CREATE UNLOGGED TABLE events AS SELECT g::bigint AS id, timestamptz '2026-12-01' + g * interval '0.288 second' AS at, ((g::bigint * 2654435761 % 4294967296 >> 8) % 1000)::int AS seller_id, ((g::bigint * 2246822519 % 4294967296 >> 8) % 200000)::int AS visitor_id,
      CASE WHEN g % 100 < 90 THEN 'view' WHEN g % 100 < 98 THEN 'cart' ELSE 'buy' END AS event, '/products/' || ((g::bigint * 3266489917 % 4294967296 >> 8) % 50000) AS page FROM generate_series(0, ${ROWS - 1}) AS g`);
    psql('ALTER TABLE events ADD PRIMARY KEY (id)');
    psql('VACUUM ANALYZE events');
    const read = (sql) => {
      const plan = JSON.parse(psql(`SET max_parallel_workers_per_gather = 0; EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`))[0].Plan;
      return (plan['Shared Hit Blocks'] + plan['Shared Read Blocks']) * 8192;
    };
    return Object.fromEntries(Object.entries(QUESTIONS).map(([key, sql]) => [key, read(sql)]));
  } finally { server.stop(); }
};
const inClickhouse = async () => {
  const ch = await startClickhouse();
  try {
    await ch.run('CREATE TABLE events (id UInt64, at DateTime, seller_id UInt32, visitor_id UInt32, event LowCardinality(String), page String) ENGINE = MergeTree ORDER BY id');
    await ch.run(`INSERT INTO events SELECT number, toDateTime('2026-12-01 00:00:00') + intDiv(number * 288, 1000), bitShiftRight(number * 2654435761 % 4294967296, 8) % 1000, bitShiftRight(number * 2246822519 % 4294967296, 8) % 200000,
      multiIf(number % 100 < 90, 'view', number % 100 < 98, 'cart', 'buy'), concat('/products/', toString(bitShiftRight(number * 3266489917 % 4294967296, 8) % 50000)) FROM numbers(${ROWS})`, { settings: { max_threads: 1, max_insert_threads: 1 } });
    await ch.run('OPTIMIZE TABLE events FINAL');
    // 디스크에서 읽은 압축된 양. 페이지 캐시에서 왔는지와 상관없이 파일에서 읽은 바이트다
    const read = async (sql) => {
      const mark = `over-${Math.random().toString(36).slice(2)}`;
      await ch.run(`${sql} FORMAT Null`, { settings: { log_comment: mark, optimize_trivial_count_query: 0, use_query_condition_cache: 0 } });
      await ch.run('SYSTEM FLUSH LOGS');
      return Number((await ch.one(`SELECT ProfileEvents['ReadCompressedBytes'] AS b FROM system.query_log WHERE type = 'QueryFinish' AND log_comment = '${mark}'`)).b);
    };
    const all = {};
    for (const [key, sql] of Object.entries(QUESTIONS)) all[key] = await read(sql);
    return all;
  } finally { ch.stop(); }
};
let once;
const both = () => { once ??= (async () => { const pg = await inPostgres(); return { pg, ch: await inClickhouse() }; })(); return once; };
const table = async (pairs) => { const { pg, ch } = await both(); return pairs.map(([label, key]) => [label, size(pg[key]), size(ch[key])]); };
export const T1 = () => table([['판매자마다 줄을 세기', 'seller'], ['번호로 한 줄 찾기', 'one']]);
export const T2 = () => table([['종류 하나만', 'kind'], ['판매자 하나만', 'seller'], ['여섯 열 모두', 'wide']]);
export const raw = both;
