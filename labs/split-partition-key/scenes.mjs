// 같은 주문을 나누지 않은 테이블, 주문한 달로 나눈 테이블, 회원으로 나눈 테이블에 담아 견준다. 컨테이너 안에서 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const [scene] = process.argv.slice(2);
const db = await session('reader');
const [ORDERS, MONTHS, MEMBERS] = [240_000, 24, 2_000];
const COLUMNS = 'order_no bigint NOT NULL, member_id int NOT NULL, amount int NOT NULL, memo text NOT NULL, at timestamptz NOT NULL';
const KINDS = ['one', 'by_month', 'by_member'];

await db.rows(`SET timezone = 'UTC'`);
await db.rows('SET max_parallel_workers_per_gather = 0');
await db.rows(`CREATE TABLE one (${COLUMNS}, PRIMARY KEY (order_no))`);
await db.rows(`CREATE TABLE by_month (${COLUMNS}, PRIMARY KEY (order_no, at)) PARTITION BY RANGE (at)`);
await db.rows(`CREATE TABLE by_member (${COLUMNS}, PRIMARY KEY (order_no, member_id)) PARTITION BY HASH (member_id)`);
await db.rows(`DO $$ BEGIN FOR i IN 0..${MONTHS - 1} LOOP
  EXECUTE format('CREATE TABLE month_%s PARTITION OF by_month FOR VALUES FROM (%L) TO (%L)', i, timestamptz '2025-01-01' + i * interval '1 month', timestamptz '2025-01-01' + (i + 1) * interval '1 month');
  EXECUTE format('CREATE TABLE member_%s PARTITION OF by_member FOR VALUES WITH (MODULUS ${MONTHS}, REMAINDER %s)', i, i);
END LOOP; END $$`);
// 주문은 2년에 고르게 흩어진다. 번호의 앞 여섯 자리는 주문한 달이다.
await db.rows(`INSERT INTO one SELECT to_char(at, 'YYYYMM')::bigint * 1000000 + i, 1 + (i * 7919) % ${MEMBERS}, 1000 + i % 9000, repeat('m', 60), at
  FROM (SELECT i, timestamptz '2025-01-01' + i * (interval '730 days' / ${ORDERS}) AS at FROM generate_series(0, ${ORDERS - 1}) i) x`);
// 3000번 회원은 2년 전 첫 달에만 주문했다.
await db.rows(`INSERT INTO one SELECT 202501900000 + i, 3000, 5000, 'old', timestamptz '2025-01-10' + i * interval '1 day' FROM generate_series(1, 3) i`);
for (const kind of KINDS.slice(1)) await db.rows(`INSERT INTO ${kind} SELECT * FROM one`);
for (const kind of KINDS) { await db.rows(`CREATE INDEX ON ${kind} (member_id, at)`); await db.rows(`VACUUM (ANALYZE) ${kind}`); }

const walk = (node, seen = []) => {
  if (node['Relation Name']) seen.push(node);
  (node.Plans ?? []).forEach((child) => walk(child, seen));
  return seen;
};
const explain = async (sql) => {
  await db.rows(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
  const root = (await db.rows(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`))[0]['QUERY PLAN'][0].Plan;
  return { parts: walk(root).filter((node) => node['Actual Loops'] > 0).length, blocks: root['Shared Hit Blocks'] + root['Shared Read Blocks'] };
};
const NO = 202612235000;
const queries = {
  recent: (t) => `SELECT * FROM ${t} WHERE member_id = 77 ORDER BY at DESC LIMIT 20`,
  quiet: (t) => `SELECT * FROM ${t} WHERE member_id = 3000 ORDER BY at DESC LIMIT 20`,
  month: (t) => `SELECT * FROM ${t} WHERE member_id = 77 AND at >= '2026-12-01' AND at < '2027-01-01'`,
  number: (t) => `SELECT * FROM ${t} WHERE order_no = ${NO}`,
  sales: (t) => `SELECT sum(amount) FROM ${t} WHERE at >= '2026-11-01' AND at < '2026-12-01'`,
};
const scenes = {
  queries: async () => {
    const seen = {};
    for (const [name, sql] of Object.entries(queries)) {
      seen[name] = {};
      for (const kind of KINDS) seen[name][kind] = await explain(sql(kind));
    }
    return seen;
  },
  // 같은 뜻의 조건을 다르게 적었을 때 보는 조각의 수
  forms: async () => {
    const count = async (where) => (await explain(`SELECT count(*) FROM by_month WHERE ${where}`)).parts;
    return {
      range: await count(`at >= '2026-12-01' AND at < '2027-01-01'`),
      trunc: await count(`date_trunc('month', at) = '2026-12-01'`),
      extract: await count(`extract(year FROM at) = 2026 AND extract(month FROM at) = 12`),
      stable: await count(`at >= now() - (now() - timestamptz '2026-12-01')`),
      number: await count(`order_no = ${NO}`),
      both: await count(`order_no = ${NO} AND at >= '2026-12-01' AND at < '2027-01-01'`),
    };
  },
  unique: async () => {
    const only = await db.run('CREATE UNIQUE INDEX ON by_month (order_no)');
    const [{ order_no: no }] = await db.rows('SELECT order_no FROM by_month ORDER BY at LIMIT 1');
    const twice = await db.run(`INSERT INTO by_month SELECT order_no, member_id, amount, memo, at + interval '3 months' FROM by_month WHERE order_no = ${no}`);
    await db.rows('CREATE TABLE order_number (order_no bigint PRIMARY KEY)');
    const first = await db.run(`INSERT INTO order_number VALUES (${no})`);
    const again = await db.run(`INSERT INTO order_number VALUES (${no})`);
    return { only, twice, first: first.ok, again: again.code };
  },
  // 조건에 나누는 컬럼이 없으면 락도 조각마다 얻는다
  locks: async () => {
    const seen = {};
    for (const [name, sql] of [['without', `SELECT count(*) FROM by_month WHERE order_no = ${NO}`], ['with', `SELECT count(*) FROM by_month WHERE order_no = ${NO} AND at >= '2026-12-01' AND at < '2027-01-01'`]]) {
      await db.rows('BEGIN');
      await db.rows(sql);
      seen[name] = (await db.one(`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE l.pid = pg_backend_pid() AND (c.relname LIKE 'month%' OR c.relname LIKE 'by_month%')`)).n;
      await db.rows('COMMIT');
    }
    return seen;
  },
  // 상태로 나누면 상태를 바꿀 때 행이 다른 조각으로 옮겨 간다
  moving: async () => {
    await db.rows('CREATE TABLE by_status (order_no bigint NOT NULL, status text NOT NULL, memo text, PRIMARY KEY (order_no, status)) PARTITION BY LIST (status)');
    await db.rows(`CREATE TABLE status_paid PARTITION OF by_status FOR VALUES IN ('paid')`);
    await db.rows(`CREATE TABLE status_sent PARTITION OF by_status FOR VALUES IN ('sent')`);
    await db.rows('CREATE TABLE no_split (order_no bigint PRIMARY KEY, status text NOT NULL, memo text)');
    const seen = {};
    const [sender, other] = [await session('sender'), await session('other')];
    for (const table of ['no_split', 'by_status']) {
      await db.rows(`INSERT INTO ${table} VALUES (1, 'paid', NULL)`);
      await sender.rows('BEGIN');
      await sender.rows(`UPDATE ${table} SET status = 'sent' WHERE order_no = 1`);
      const second = other.run(`UPDATE ${table} SET memo = 'gift' WHERE order_no = 1`);
      await waitBlocked(db, other.pid);
      await sender.rows('COMMIT');
      const { ok, code } = await second;
      seen[table] = ok ? 'ok' : code;
    }
    await Promise.all([sender.end(), other.end()]);
    return seen;
  },
  // 원고의 코드가 번호에서 달을 꺼내 한 조각만 보는지
  lookup: async () => {
    const { findOrder, monthOf } = await openChapter('data-split/03-partition-key').evaluate('번호에서 달을 꺼내 함께 찾기', {}, ['findOrder', 'monthOf']);
    await db.rows('ALTER TABLE by_month RENAME TO orders');
    const order = await findOrder(db.client, NO);
    await db.rows('BEGIN');
    await findOrder(db.client, NO);
    const { n } = await db.one(`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE l.pid = pg_backend_pid() AND c.relname LIKE 'month%' AND c.relkind = 'r'`);
    await db.rows('COMMIT');
    return { found: Number(order.order_no) === NO, parts: n, month: monthOf(NO) };
  },
};
report(await scenes[scene]());
await db.end();
