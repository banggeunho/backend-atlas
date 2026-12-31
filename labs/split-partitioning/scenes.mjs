// 날짜로 나눈 접속 기록을 떼어 내고, 새 조각을 붙인다. 컨테이너 안에서 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const [scene] = process.argv.slice(2);
const db = await session('worker');
const DAY = 100_000;
const day = (n) => `2026-12-${String(n).padStart(2, '0')}`;
const COLUMNS = 'id bigint NOT NULL, member_id int NOT NULL, path text NOT NULL, at timestamptz NOT NULL';
const rowsOf = (n, count = DAY) => `SELECT ${n} * 1000000 + i, i % 9000, '/item/' || i, timestamptz '${day(n)}' + i * interval '0.5 second' FROM generate_series(1, ${count}) i`;

const plain = async (days) => {
  await db.rows('DROP TABLE IF EXISTS access_log CASCADE');
  await db.rows(`CREATE TABLE access_log (${COLUMNS}, PRIMARY KEY (id, at)) WITH (autovacuum_enabled = off)`);
  for (const n of days) await db.rows(`INSERT INTO access_log ${rowsOf(n)}`);
  await db.rows('VACUUM (ANALYZE) access_log');
};
const split = async (days, count = DAY) => {
  await db.rows('DROP TABLE IF EXISTS access_log CASCADE');
  await db.rows(`CREATE TABLE access_log (${COLUMNS}, PRIMARY KEY (id, at)) PARTITION BY RANGE (at)`);
  for (const n of days) {
    await db.rows(`CREATE TABLE access_log_${n} PARTITION OF access_log FOR VALUES FROM ('${day(n)}') TO ('${day(n + 1)}')`);
    await db.rows(`INSERT INTO access_log ${rowsOf(n, count)}`);
  }
  await db.rows('VACUUM (ANALYZE) access_log');
};
const total = async () => Number((await db.one(`SELECT sum(pg_total_relation_size(relid)) AS n FROM pg_partition_tree('access_log')`)).n || (await db.one(`SELECT pg_total_relation_size('access_log') AS n`)).n);
const measure = async (work) => {
  const size = await total();
  const { at } = await db.one('SELECT pg_current_wal_insert_lsn() AS at');
  await work();
  const wal = Number((await db.one('SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), $1) AS n', [at])).n);
  return { walKB: Math.round(wal / 1000), kept: (await total()) / size, rows: (await db.one('SELECT count(*)::int AS n FROM access_log')).n };
};
// 트랜잭션 안에서 얻은 가장 센 테이블 락
const lockOf = async (sql, table = 'access_log') => {
  await db.rows('BEGIN');
  const done = await db.run(sql);
  const locks = done.ok ? await db.rows('SELECT mode FROM pg_locks WHERE pid = pg_backend_pid() AND relation = $1::regclass', [table]) : [];
  await db.rows('ROLLBACK');
  return done.ok ? locks.map(({ mode }) => mode) : done;
};

const scenes = {
  remove: async () => {
    const seen = {};
    await plain([1, 2, 3]);
    seen.delete = await measure(() => db.rows(`DELETE FROM access_log WHERE at < '${day(2)}'`));
    await split([1, 2, 3]);
    seen.detach = await measure(async () => {
      await db.rows('ALTER TABLE access_log DETACH PARTITION access_log_1 CONCURRENTLY');
      await db.rows('DROP TABLE access_log_1');
    });
    return seen;
  },
  locks: async () => {
    await split([1, 2], 100);
    await db.rows(`CREATE TABLE next_day (LIKE access_log INCLUDING ALL, CHECK (at >= '${day(3)}' AND at < '${day(4)}'))`);
    return {
      drop: await lockOf('DROP TABLE access_log_1'),
      detach: await lockOf('ALTER TABLE access_log DETACH PARTITION access_log_1'),
      create: await lockOf(`CREATE TABLE access_log_3 PARTITION OF access_log FOR VALUES FROM ('${day(3)}') TO ('${day(4)}')`),
      attach: await lockOf(`ALTER TABLE access_log ATTACH PARTITION next_day FOR VALUES FROM ('${day(3)}') TO ('${day(4)}')`),
      inTransaction: await lockOf('ALTER TABLE access_log DETACH PARTITION access_log_1 CONCURRENTLY'),
    };
  },
  // 오늘 조각이 없을 때와 기본 조각이 있을 때
  missing: async () => {
    await split([1, 2], 100);
    const insert = () => db.run(`INSERT INTO access_log ${rowsOf(3, 10)}`);
    const create = () => db.run(`CREATE TABLE access_log_3 PARTITION OF access_log FOR VALUES FROM ('${day(3)}') TO ('${day(4)}')`);
    const without = await insert();
    await db.rows('CREATE TABLE access_log_rest PARTITION OF access_log DEFAULT');
    const withDefault = await insert();
    const late = await create();
    const detach = await db.run('ALTER TABLE access_log DETACH PARTITION access_log_1 CONCURRENTLY');
    return { without, withDefault, late, detach };
  },
  // 경계를 정한 연결의 시간대가 다르면 겹치거나 빈다
  zones: async () => {
    const seen = {};
    for (const [name, first, second] of [['utcThenSeoul', 'UTC', 'Asia/Seoul'], ['seoulThenUtc', 'Asia/Seoul', 'UTC']]) {
      await split([], 0);
      await db.rows(`SET timezone = '${first}'`);
      await db.rows(`CREATE TABLE a PARTITION OF access_log FOR VALUES FROM ('${day(30)}') TO ('${day(31)}')`);
      await db.rows(`SET timezone = '${second}'`);
      const made = await db.run(`CREATE TABLE b PARTITION OF access_log FOR VALUES FROM ('${day(31)}') TO ('2027-01-01')`);
      const between = await db.run(`INSERT INTO access_log VALUES (1, 1, '/', '2026-12-31 05:00+09')`);
      seen[name] = { made: made.ok, code: made.code, between: between.ok };
    }
    return seen;
  },
  // 원고의 코드로 지금 있는 테이블을 첫 조각으로 붙인다
  adopt: async () => {
    const book = openChapter('data-split/02-partitioning');
    const many = async (title) => { for (const one of book.codeOf(title).split(';').map((x) => x.trim()).filter(Boolean)) await db.rows(one); };
    const seen = {};
    for (const checked of [true, false]) {
      await db.rows('DROP TABLE IF EXISTS access_log, log_old, log_20261130, log_20261231 CASCADE');
      await db.rows(`CREATE TABLE access_log (${COLUMNS}, PRIMARY KEY (id))`);
      await db.rows(`INSERT INTO access_log ${rowsOf(1)}`);
      await db.rows('VACUUM (ANALYZE) access_log');
      await many('미리 준비하기');
      if (!checked) await db.rows('ALTER TABLE access_log DROP CONSTRAINT before_split');
      const read = async () => { await db.rows('SELECT pg_stat_force_next_flush()'); return Number((await db.one(`SELECT seq_tup_read AS n FROM pg_stat_all_tables WHERE relname IN ('access_log', 'log_old') ORDER BY n DESC LIMIT 1`)).n); };
      const before = await read();
      await many('이름을 바꿔 끼우기');
      seen[checked ? 'checked' : 'unchecked'] = (await read()) - before;
    }
    seen.rows = (await db.one('SELECT count(*)::int AS n FROM access_log')).n;
    // 이어서 날짜 조각을 붙이고 떼어 본다.
    await split([], 0);
    await db.rows(`CREATE TABLE log_20261130 PARTITION OF access_log FOR VALUES FROM ('2026-11-30') TO ('2026-12-01')`);
    await many('내일 조각을 따로 만들어 붙이기');
    await db.rows(`INSERT INTO access_log VALUES (1, 1, '/', '2026-12-31 12:00')`);
    await many('하루치 떼어 버리기');
    seen.parts = (await db.rows(`SELECT relid::regclass::text AS name FROM pg_partition_tree('access_log') WHERE isleaf`)).map(({ name }) => name);
    await db.rows('DROP TABLE access_log');
    await many('날짜로 나누는 테이블');
    return seen;
  },
};
report(await scenes[scene]());
await db.end();
