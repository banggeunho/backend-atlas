// 멈춘 실행을 알아보고 넘겨받은 뒤, 옛 프로세스가 깨어나 저장하려 할 때를 본다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { outcome, report, session, waitBlocked } from '../tx-common/session.mjs';

const book = openChapter('batch/07-stuck-run');
const BEAT = book.codeOf('묶음을 끝낼 때마다 신호 남기기');
const TAKE = book.codeOf('멈춘 실행 넘겨받기');
const CHECK = book.codeOf('저장하기 전에 세대 확인하기');
const FINISH = book.codeOf('끝났다고 적기');
const PLAIN = CHECK.replace('\nFOR SHARE', '');

const watch = await session('watch');
const reset = () => watch.rows(`DROP TABLE IF EXISTS runs, sums;
  CREATE TABLE runs (run_no int PRIMARY KEY, status text DEFAULT 'running', generation int DEFAULT 1, started_at timestamptz DEFAULT now(), heartbeat_at timestamptz NOT NULL DEFAULT now(), chunk_at timestamptz);
  CREATE TABLE sums (generation int);
  INSERT INTO runs (run_no, heartbeat_at) VALUES (41, now() - interval '11 minutes')`);
const withSessions = async (names, work) => {
  const all = await Promise.all(names.map((name) => session(name)));
  try { return await work(...all); } finally { await Promise.all(all.map((one) => one.end())); }
};
const savedBy = async (generation) => (await watch.one('SELECT count(*)::int AS n FROM sums WHERE generation = $1', [generation])).n > 0;
const allowed = async (client, check) => !check || (await client.rows(check, [41, 1])).length > 0;
const save = (client) => client.rows('INSERT INTO sums VALUES (1)');

const scenes = {
  async judge() {
    await reset();
    await watch.rows(`TRUNCATE runs; INSERT INTO runs (run_no, started_at, heartbeat_at, chunk_at) VALUES
      (1, now() - interval '8 hours', now() - interval '30 seconds', now() - interval '1 minute'),
      (2, now() - interval '1 hour', now() - interval '50 minutes', now() - interval '50 minutes'),
      (3, now() - interval '8 hours', now() - interval '30 seconds', now() - interval '3 hours')`);
    const dead = async (condition) => (await watch.rows(`SELECT ${condition} AS dead FROM runs ORDER BY run_no`)).map((row) => row.dead);
    const old = (column, limit) => `${column} < now() - interval '${limit}'`;
    return [await dead(old('started_at', '6 hours')), await dead(old('heartbeat_at', '10 minutes')), await dead(old('chunk_at', '10 minutes'))];
  },
  async wake() {
    const rows = [];
    for (const check of [null, PLAIN, CHECK]) {
      await reset();
      await withSessions(['old', 'new'], async (old, fresh) => {
        await fresh.rows(TAKE, [41]);
        await old.rows('BEGIN');
        if (await allowed(old, check)) await save(old);
        await old.rows('COMMIT');
      });
      const before = await savedBy(1);
      await reset();
      const between = await withSessions(['old', 'new'], async (old, fresh) => {
        await old.rows('BEGIN');
        await allowed(old, check);
        const taking = fresh.rows(TAKE, [41]);
        const waited = await Promise.race([taking.then(() => false), waitBlocked(watch, fresh.pid).then(() => true)]);
        await save(old);
        await old.rows('COMMIT');
        return { waited, taken: (await taking)[0].generation };
      });
      rows.push({ before, between: { ...between, saved: await savedBy(1) } });
    }
    return rows;
  },
  async bothTake() {
    await reset();
    return withSessions(['a', 'b'], async (a, b) => {
      await a.rows('BEGIN');
      const first = await a.rows(TAKE, [41]);
      const second = b.rows(TAKE, [41]);
      await waitBlocked(watch, b.pid);
      await a.rows('COMMIT');
      const beat = (await b.run(BEAT, [41, 1])).count;
      return { first: first.length, second: (await second).length, oldBeat: beat, newBeat: (await a.run(BEAT, [41, 2])).count,
        oldFinish: (await b.run(FINISH, [41, 1, 'failed'])).count, newFinish: (await a.run(FINISH, [41, 2, 'done'])).count };
    });
  },
  // 저장하는 둘이 서로 기다리는지. FOR UPDATE로 바꾸면 줄을 선다.
  async together() {
    const waits = async (sql) => {
      await reset();
      return withSessions(['a', 'b'], async (a, b) => {
        await a.rows('BEGIN'); await b.rows('BEGIN');
        await a.rows(sql, [41, 1]);
        const other = b.rows(sql, [41, 1]);
        const waited = await Promise.race([other.then(() => false), waitBlocked(watch, b.pid).then(() => true)]);
        await a.rows('COMMIT'); await other; await b.rows('COMMIT');
        return waited;
      });
    };
    return { share: await waits(CHECK), update: await waits(CHECK.replace('FOR SHARE', 'FOR UPDATE')) };
  },
  async beatInside() {
    await reset();
    return withSessions(['a', 'b'], async (a, b) => {
      await a.rows('BEGIN'); await b.rows('BEGIN');
      await a.rows(CHECK, [41, 1]); await b.rows(CHECK, [41, 1]);
      const first = outcome(a.client.query(BEAT, [41, 1]));
      await waitBlocked(watch, a.pid);
      const second = outcome(b.client.query(BEAT, [41, 1]));
      const finish = async (client, result) => { const done = await result; await client.rows(done.ok ? 'COMMIT' : 'ROLLBACK'); return done.code ?? 'ok'; };
      return (await Promise.all([finish(a, first), finish(b, second)])).sort();
    });
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
