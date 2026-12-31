// 만료된 알림을 지우는 방법을 견준다. 컨테이너 안에서 쓴다. 사용: node scenes.mjs <장면>
import { evaluate, openChapter } from '../kafka-common/manuscript.mjs';
import { report, session, waitBlocked } from '../tx-common/session.mjs';

const [scene, ...args] = process.argv.slice(2);
const db = await session('cleaner');
const [EXPIRED, LIVE, SIZE] = [200_000, 100_000, 5_000];
const CUT = `timestamptz '2026-12-01'`;

const fill = async () => {
  await db.rows('DROP TABLE IF EXISTS notice_read, notice');
  await db.rows(`CREATE TABLE notice (id bigint PRIMARY KEY, member_id int NOT NULL, body text NOT NULL, expires_at timestamptz NOT NULL) WITH (autovacuum_enabled = off)`);
  await db.rows(`INSERT INTO notice SELECT i, i % 9000, repeat('x', 80), CASE WHEN i <= ${EXPIRED} THEN ${CUT} - i * interval '1 second' ELSE ${CUT} + interval '100 years' END FROM generate_series(1, ${EXPIRED + LIVE}) i`);
  await db.rows('CREATE INDEX notice_expires ON notice (expires_at, id)');
  await db.rows('VACUUM (ANALYZE) notice');
};
const size = async () => Number((await db.one(`SELECT pg_relation_size('notice') AS n`)).n);
const left = async () => (await db.one(`SELECT count(*)::int AS n FROM notice WHERE expires_at < ${CUT}`)).n;
const wal = async (work) => {
  const { at } = await db.one('SELECT pg_current_wal_insert_lsn() AS at');
  await work();
  return Math.round(Number((await db.one('SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(), $1) AS n', [at])).n) / 1e6);
};
const once = () => db.client.query(`DELETE FROM notice WHERE expires_at < ${CUT}`);
const batch = () => db.client.query(`DELETE FROM notice WHERE id IN (SELECT id FROM notice WHERE expires_at < ${CUT} ORDER BY expires_at, id LIMIT ${SIZE})`);
let nextId = 1_000_000;
const arrive = async (count) => {
  await db.rows(`INSERT INTO notice SELECT ${nextId} + i, 1, repeat('x', 80), ${CUT} + interval '100 years' FROM generate_series(1, ${count}) i`);
  nextId += count;
};
const batches = async (each = () => {}) => {
  for (;;) {
    const { rowCount } = await batch();
    if (rowCount === 0) return;
    await each(rowCount);
  }
};

const scenes = {
  // 한 번에 지울 때와 나눠 지울 때 남는 것
  compare: async () => {
    const seen = {};
    for (const [name, work] of [['once', once], ['batches', () => batches()]]) {
      await fill();
      seen[name] = { wal: await wal(work), left: await left() };
    }
    // 지우는 동안 같은 수의 새 알림이 온다.
    await fill();
    const before = await size();
    await db.rows('BEGIN');
    await once();
    await arrive(EXPIRED);
    await db.rows('COMMIT');
    seen.once.grown = (await size()) / before;
    await fill();
    await batches(async (count) => { await db.rows('VACUUM notice'); await arrive(count); });
    seen.batches.grown = (await size()) / before;
    // 절반쯤에서 연결이 끊긴다.
    for (const name of ['once', 'batches']) {
      await fill();
      const worker = await session('worker');
      await worker.rows('BEGIN');
      for (let i = 0; i < EXPIRED / SIZE / 2; i += 1) {
        await worker.rows(`DELETE FROM notice WHERE id IN (SELECT id FROM notice WHERE expires_at < ${CUT} ORDER BY expires_at, id LIMIT ${SIZE})`);
        if (name === 'batches') { await worker.rows('COMMIT'); await worker.rows('BEGIN'); }
      }
      await db.rows('SELECT pg_terminate_backend($1, 5000)', [worker.pid]);
      seen[name].afterCut = EXPIRED - (await left());
    }
    return seen;
  },
  // 묶음마다 처음부터 찾을 때와 이어서 찾을 때 읽는 블록
  walk: async () => {
    const seen = {};
    for (const [name, held, resume] of [['plain', false, false], ['held', true, false], ['resumed', true, true]]) {
      await fill();
      const old = await session('report');
      if (held) { await old.rows('BEGIN ISOLATION LEVEL REPEATABLE READ'); await old.rows('SELECT count(*) FROM notice'); }
      let last = ['-infinity', 0];
      const blocks = [];
      for (let i = 0; i < EXPIRED / SIZE; i += 1) {
        const from = resume ? `AND (expires_at, id) > ('${last[0]}', ${last[1]})` : '';
        const [plan] = await db.rows(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT expires_at, id FROM notice WHERE expires_at < ${CUT} ${from} ORDER BY expires_at, id LIMIT ${SIZE}`);
        const root = plan['QUERY PLAN'][0].Plan;
        blocks.push(root['Shared Hit Blocks'] + root['Shared Read Blocks']);
        const rows = await db.rows(`WITH picked AS MATERIALIZED (SELECT expires_at, id FROM notice WHERE expires_at < ${CUT} ${from} ORDER BY expires_at, id LIMIT ${SIZE}), gone AS (DELETE FROM notice n USING picked p WHERE n.id = p.id) SELECT expires_at::text AS at, id FROM picked ORDER BY expires_at DESC, id DESC LIMIT 1`);
        last = [rows[0].at, rows[0].id];
      }
      await old.end();
      seen[name] = { first: blocks[0], last: blocks.at(-1), sum: blocks.reduce((a, b) => a + b, 0), left: await left() };
    }
    return seen;
  },
  // 고른 뒤 지우기 전에 손님이 보관을 누른다
  kept: async () => {
    const book = openChapter('data-split/01-bulk-delete');
    const seen = {};
    const naive = { text: `DELETE FROM notice WHERE id IN (SELECT id FROM notice WHERE expires_at < $1 ORDER BY expires_at, id LIMIT $2)`, values: ['2026-12-01', 3] };
    const { removeBatch } = await book.evaluate('만료된 알림 한 묶음 지우기', {}, ['removeBatch']);
    const again = { text: naive.text.replace('WHERE id IN', 'WHERE expires_at < $1 AND id IN'), values: naive.values };
    for (const [name, work] of [['naive', () => db.client.query(naive)], ['again', () => db.client.query(again)], ['locked', () => removeBatch(db.client, { cut: '2026-12-01', last: { at: '-infinity', id: 0 }, size: 3 })]]) {
      await fill();
      const [member, watch] = [await session('member'), await session('watch')];
      const { id } = await db.one(`SELECT id FROM notice ORDER BY expires_at, id LIMIT 1`);
      await member.rows('BEGIN');
      await member.rows(`UPDATE notice SET expires_at = 'infinity' WHERE id = ${id}`);
      const deleting = work();
      const waited = name === 'locked' ? false : await waitBlocked(watch, db.pid);
      if (name === 'locked') await deleting;
      await member.rows('COMMIT');
      const result = await deleting;
      seen[name] = { waited: Boolean(waited), count: result.count ?? result.rowCount, kept: (await db.rows(`SELECT 1 FROM notice WHERE id = ${id}`)).length === 1 };
      await Promise.all([member.end(), watch.end()]);
    }
    return seen;
  },
  // 삭제가 먼저면 보관은 오류 없이 0건으로 끝난다
  late: async () => {
    await fill();
    const [member, watch] = [await session('member'), await session('watch')];
    await db.rows('BEGIN');
    await db.rows(`DELETE FROM notice WHERE id = 1`);
    const keeping = member.client.query(`UPDATE notice SET expires_at = 'infinity' WHERE id = 1 RETURNING id`);
    const waited = Boolean(await waitBlocked(watch, member.pid));
    await db.rows('COMMIT');
    const { rowCount } = await keeping;
    await Promise.all([member.end(), watch.end()]);
    return { waited, rowCount };
  },
  // 끝까지 돌리면 만료된 것만 사라진다
  whole: async () => {
    const book = openChapter('data-split/01-bulk-delete');
    await fill();
    const { removeBatch } = await book.evaluate('만료된 알림 한 묶음 지우기', {}, ['removeBatch']);
    const { cleanUp } = await book.evaluate('걸린 시간만큼 쉬기', { db: db.client, removeBatch, stopped: () => false, replicaIsLate: async () => false, clock: { now: () => 0, sleep: async () => {} } }, ['cleanUp']);
    // 지우기 전에도 만료된 것은 보이지 않는다
    const read = async (member) => (await db.client.query(book.codeOf('만료된 것은 읽지 않기'), [member])).rows.map((row) => Number(row.id));
    const shown = await read(1);
    const total = await cleanUp('2026-12-01');
    return { total, left: await left(), alive: (await db.one('SELECT count(*)::int AS n FROM notice')).n, shown, onlyLive: shown.length > 0 && shown.every((id) => id > EXPIRED) };
  },
  // 읽음 기록이 알림을 가리킬 때, 가리키는 컬럼에 인덱스가 없으면
  child: async () => {
    await fill();
    await db.rows('CREATE TABLE notice_read (notice_id bigint NOT NULL REFERENCES notice (id), read_at timestamptz NOT NULL) WITH (autovacuum_enabled = off)');
    await db.rows(`INSERT INTO notice_read SELECT ${EXPIRED} + 1 + i % ${LIVE - 1}, now() FROM generate_series(1, 20000) i`);
    await db.rows('ANALYZE notice_read');
    const scans = async () => { await db.rows('SELECT pg_stat_force_next_flush()'); return db.one(`SELECT seq_scan::int AS seq, coalesce(idx_scan, 0)::int AS idx FROM pg_stat_user_tables WHERE relname = 'notice_read'`); };
    // 외래 키를 확인하는 실행 계획이 연결에 남으므로 잴 때마다 새 연결을 쓴다.
    const remove = async (from) => {
      const [before, worker] = [await scans(), await session('worker')];
      await worker.rows(`DELETE FROM notice WHERE id BETWEEN ${from} AND ${from + 99}`);
      await worker.end();
      const after = await scans();
      return { seq: after.seq - before.seq, idx: after.idx - before.idx };
    };
    const without = await remove(1);
    await db.rows('CREATE INDEX ON notice_read (notice_id)');
    await db.rows('ANALYZE notice_read');
    return { without, with: await remove(101) };
  },
};
report(await scenes[scene](...args));
await db.end();
