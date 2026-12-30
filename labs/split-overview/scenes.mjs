// 같은 주문 40만 건에 처방을 하나씩 쓰고, 목록이 읽는 블록과 파일의 크기를 잰다. 컨테이너 안에서 돌린다.
import { report, session } from '../tx-common/session.mjs';

const db = await session('overview');
const [ROWS, MEMBERS, DAYS] = [400_000, 2_000, 720];
const COLUMNS = `id int NOT NULL, member int NOT NULL, placed_at date NOT NULL, note text NOT NULL`;
// 720일에 걸쳐 순서대로 쌓인 주문. 회원은 골고루 섞인다.
const fill = (where = 'true') => db.rows(`INSERT INTO orders SELECT id, member, placed_at, repeat('x', 80) FROM (
  SELECT n AS id, 1 + (n::bigint * 7919 % ${MEMBERS})::int AS member, date '2025-01-01' + (n::bigint * ${DAYS} / ${ROWS + 1})::int AS placed_at
  FROM generate_series(1, ${ROWS}) n) s WHERE ${where}`);
const CUT = `date '2025-01-01' + ${DAYS / 2}`;
const plain = async (where) => {
  await db.rows(`CREATE TABLE orders (${COLUMNS})`);
  await fill(where);
};
const byMember = () => db.rows('CREATE INDEX ON orders (member)');

const parts = async () => {
  await db.rows(`CREATE TABLE orders (${COLUMNS}) PARTITION BY RANGE (placed_at)`);
  for (let i = 0; i < 24; i += 1) await db.rows(`CREATE TABLE orders_${i} PARTITION OF orders FOR VALUES FROM (date '2025-01-01' + ${i * 30}) TO (date '2025-01-01' + ${(i + 1) * 30})`);
  await fill();
  await byMember();
  for (let i = 0; i < 12; i += 1) await db.rows(`DROP TABLE orders_${i}`);
};
const CURES = {
  asIs: async () => { await plain(); await byMember(); },
  index: async () => { await plain(); await db.rows('CREATE INDEX ON orders (member, placed_at, id)'); },
  erase: async () => { await plain(); await byMember(); await db.rows(`DELETE FROM orders WHERE placed_at < ${CUT}`); },
  parts,
  shard: async () => { await plain('member % 2 = 0'); await byMember(); },
};

const blocks = (node) => node['Shared Hit Blocks'] + node['Shared Read Blocks'];
const listCost = async () => {
  const { rows } = await db.client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT * FROM orders WHERE member = 42 ORDER BY placed_at DESC, id DESC LIMIT 20`);
  return blocks(rows[0]['QUERY PLAN'][0].Plan);
};
const size = async () => Number((await db.one(`SELECT sum(pg_relation_size(relid)) AS n FROM pg_partition_tree('orders')`)).n ?? 0);
const plainSize = async () => Number((await db.one(`SELECT pg_relation_size('orders') AS n`)).n);

await db.rows('SET max_parallel_workers_per_gather = 0');
const seen = {};
for (const [name, cure] of Object.entries(CURES)) {
  await db.rows('DROP TABLE IF EXISTS orders CASCADE');
  await cure();
  await db.rows('VACUUM ANALYZE orders');
  seen[name] = { list: await listCost(), bytes: (await plainSize()) || (await size()), rows: (await db.one('SELECT count(*)::int AS n FROM orders')).n };
}
report(seen);
await db.end();
