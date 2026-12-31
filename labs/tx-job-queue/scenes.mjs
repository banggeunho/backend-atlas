// 작업을 나눠 갖고 되찾는 장면. 상대가 기다리는 것을 확인한 뒤 다음 문장을 보낸다.
import { report, session, waitBlocked, waitUntil } from '../tx-common/session.mjs';
import { commitIf, finishPoint, replaceOnce, statements, stepQuery } from './book.mjs';

const watch = await session('감시');
const workers = [];
for (const n of [1, 2, 3, 4]) workers.push(await session(`워커 ${n}`));
const [a, b] = workers;

const reset = async (jobs = 100) => {
  await watch.rows('TRUNCATE job RESTART IDENTITY');
  await watch.rows(`INSERT INTO job (kind, order_id) SELECT 'order-mail', n FROM generate_series(1, $1::int) n`, [jobs]);
};
const ids = ({ rows }) => rows.map((row) => Number(row.id));
const claimOne = () => statements('작업 하나 가져가기')[0];
const PICK = `SELECT id FROM job WHERE status = 'pending' ORDER BY id LIMIT 1`;
const set = (where) => `UPDATE job SET status = 'running' WHERE id = (${where}) RETURNING id`;

// 넷이 차례로 시작하고, 끝나는 대로 하나씩 커밋한다. 그때마다 기다리는 워커를 센다.
const race = async (sql) => {
  await reset();
  const results = workers.map(() => null);
  const start = (i) => workers[i].run(sql).then((result) => { results[i] = result; });
  const settled = (i) => waitUntil(async () => results[i] || (await blocked([i])) === 1, `워커 ${i + 1}의 상태`);
  const blocked = async (list) => (await watch.one(
    `SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = ANY ($1) AND wait_event_type = 'Lock'`, [list.map((i) => workers[i].pid)])).n;
  for (const i of workers.keys()) {
    await workers[i].rows('BEGIN');
    start(i);
    await settled(i);
  }
  const left = new Set(workers.keys());
  const steps = [];
  while (left.size) {
    const done = await waitUntil(() => { const i = [...left].find((k) => results[k]); return i === undefined ? null : { i }; }, '끝난 워커');
    left.delete(done.i);
    const waiting = await waitUntil(async () => {
      const list = [...left].filter((i) => !results[i]);
      return (await blocked(list)) === list.length ? { n: list.length } : null;
    }, '나머지의 상태');
    steps.push({ got: ids(results[done.i]), waiting: waiting.n });
    await workers[done.i].rows('COMMIT');
  }
  return steps;
};

const PLANNERS = ['hashjoin', 'mergejoin', 'hashagg', 'sort', 'material', 'memoize'];
const free = async () => (await watch.rows(`SELECT id FROM job WHERE status = 'pending' FOR UPDATE SKIP LOCKED`)).length;
const locked = async (sql, off) => {
  await reset();
  await watch.rows('ANALYZE job');
  await a.rows('BEGIN');
  for (const name of off) await a.rows(`SET LOCAL enable_${name} = off`);
  const { count } = await a.run(sql);
  const held = 100 - (await free());
  await a.rows('ROLLBACK');
  return [count, held];
};

const claim = () => statements('기한과 번호를 남기며 가져가기')[0];
const [FINISH, RECLAIM] = [() => statements('완료 표시와 되찾기')[0], () => statements('완료 표시와 되찾기')[1]];
const finish = (worker, attempt) => worker.run(FINISH().replace(/id = \d+/, 'id = 1').replace(/attempt = \d+/, `attempt = ${attempt}`));
const expire = () => watch.rows(`UPDATE job SET lease_until = clock_timestamp() - interval '1 s' WHERE status = 'running'`);
const job = () => watch.one('SELECT status, attempt FROM job WHERE id = 1');

// 앞 워커가 멈춘 사이 기한이 지나 뒤 워커가 같은 작업을 가져간다.
const handOver = async () => {
  await reset(1);
  const first = await a.one(claim());
  await expire();
  const back = await watch.rows(RECLAIM());
  const second = await b.one(claim());
  return { first, back, second };
};
const UNCHECKED = { done: `UPDATE job SET status = 'done' WHERE id = 1`, retry: `UPDATE job SET status = 'pending' WHERE id = 1` };
// 본문의 설명대로, 되찾을 때의 횟수 한도와 완료 표시의 확인을 합친다.
const retryChecked = (attempt) => {
  const limited = RECLAIM().match(/CASE[\s\S]+END/)[0];
  return FINISH().replace(/id = \d+/, 'id = 1').replace(/attempt = \d+/, `attempt = ${attempt}`).replace("'done'", limited);
};
// 여러 개를 가져가는 문장에 하나를 가져갈 때의 번호와 기한을 넣는다.
const leasedMany = () => {
  const [, lease] = claim().match(/(attempt = attempt \+ 1,\s+lease_until = [^\n]+)/);
  return statements('여러 개를 한 번에 가져가기')[0].replace("SET status = 'running'", `SET status = 'running', ${lease}`)
    .replace('RETURNING job.id', 'RETURNING job.id, job.order_id, job.attempt');
};
const expiredOf = async () => Number((await watch.rows(statements('빠진 작업과 밀린 작업 찾기')[1])).find((row) => row.status === 'running')?.expired ?? 0);

const SCENES = {
  forUpdate: () => race(set(`${PICK} FOR UPDATE`)),
  skipLocked: () => race(claimOne()),
  noLock: () => race(`${set(PICK).replace(' RETURNING', " AND status = 'pending' RETURNING")}`),
  noCheck: () => race(set(PICK)),
  shapes: async () => {
    const many = statements('여러 개를 한 번에 가져가기')[0];
    const skip = `${PICK} FOR UPDATE SKIP LOCKED`;
    const inList = set(skip).replace('id = (', 'id IN (');
    const array = `UPDATE job SET status = 'running' WHERE id = ANY (ARRAY(${skip.replace('LIMIT 1', 'LIMIT 10')})) RETURNING id`;
    const result = { off: PLANNERS };
    for (const [name, sql] of Object.entries({ one: claimOne(), many, inList, array })) result[name] = [await locked(sql, []), await locked(sql, PLANNERS)];
    return result;
  },
  // 테이블 락은 SKIP LOCKED로도 건너뛰지 못한다.
  tableLock: async () => {
    await reset();
    await a.rows('BEGIN');
    await a.rows('LOCK TABLE job IN ACCESS EXCLUSIVE MODE');
    const waiting = b.run(claimOne());
    await waitBlocked(watch, b.pid);
    const { wait_event_type: type, wait_event: event } = (await watch.rows(stepQuery(3))).find((row) => row.pid === b.pid);
    await a.rows('ROLLBACK');
    return { type, event, got: ids(await waiting) };
  },
  // 워커가 죽으면 행 락은 풀리고, 커밋한 표시는 남는다.
  killed: async () => {
    await reset(1);
    const c = await session('죽을 워커');
    await c.rows('BEGIN');
    await c.rows(claimOne());
    await watch.rows('SELECT pg_terminate_backend($1)', [c.pid]);
    await waitUntil(async () => (await free()) === 1, '행 락이 풀림');
    const held = await job();
    const d = await session('죽을 워커');
    await d.rows(claim());
    await watch.rows('SELECT pg_terminate_backend($1)', [d.pid]);
    const marked = await job();
    const early = await watch.run(RECLAIM());
    await expire();
    return { held, marked, early: early.count, late: await watch.rows(RECLAIM()) };
  },
  handOver,
  lateDone: async () => {
    await handOver();
    const checked = [(await finish(a, 1)).count, await job()];
    const own = [(await finish(b, 2)).count, await job()];
    await handOver();
    const unchecked = [(await a.run(UNCHECKED.done)).count, await job()];
    return { checked, own, unchecked };
  },
  lateRetry: async () => {
    await handOver();
    await finish(b, 2);
    const checked = [(await a.run(retryChecked(1))).count, await job()];
    const unchecked = [(await a.run(UNCHECKED.retry)).count, await job()];
    return { checked, unchecked, again: await a.one(claim()) };
  },
  // 두 워커가 같은 작업의 포인트를 더한다. ignore는 0줄이어도 그대로 커밋한다.
  points: async () => {
    const always = async (client, work) => { await commitIf(client, async () => { await work(); return true; }); };
    const unchecked = finishPoint(always, (source) => replaceOnce(source, 'if (done.rowCount === 0) return false;', ''));
    const work = (worker, attempt, ignore) =>
      (ignore ? unchecked : finishPoint(commitIf))(worker.client, { id: 1, attempt, customerId: 42 });
    const run = async (order, ignore) => {
      await handOver();
      await watch.rows('UPDATE customer_point SET amount = 0');
      for (const n of order) await work([a, b][n - 1], n, ignore);
      return (await watch.one('SELECT amount FROM customer_point WHERE customer_id = 42')).amount;
    };
    await handOver();
    const missing = [await finishPoint(commitIf)(b.client, { id: 1, attempt: 2, customerId: 404 }), await job()];
    return { missing, ignored: [await run([1, 2], true), await run([2, 1], true)], kept: [await run([1, 2], false), await run([2, 1], false)] };
  },
  // 여러 개를 가져가 커밋한 뒤 워커가 끊긴다. 기한을 적은 문장만 되찾는다.
  batch: async () => {
    const run = async (sql) => {
      await reset(12);
      const c = await session('죽을 워커');
      const { count, rows } = await c.run(sql);
      const healthy = await expiredOf();
      await watch.rows('SELECT pg_terminate_backend($1)', [c.pid]);
      await watch.rows(`UPDATE job SET lease_until = clock_timestamp() - interval '1 s' WHERE lease_until IS NOT NULL`);
      return { count, attempts: [...new Set(rows.map((row) => row.attempt ?? null))], healthy, expired: await expiredOf(), back: (await watch.run(RECLAIM())).count };
    };
    return { bare: await run(statements('여러 개를 한 번에 가져가기')[0]), leased: await run(leasedMany()) };
  },
  // 되찾았지만 아무도 가져가지 않은 작업의 기한을 앞의 워커가 늘린다.
  extend: async () => {
    await reset(1);
    await a.rows(claim());
    await expire();
    await watch.rows(RECLAIM());
    const longer = (more) => `UPDATE job SET lease_until = now() + interval '5 min' WHERE id = 1 AND attempt = 1${more}`;
    const checked = (await a.run(longer(" AND status = 'running'"))).count;
    return { checked, numberOnly: (await a.run(longer(''))).count };
  },
  // 워커가 오류를 받고 직접 대기로 돌려놓는다.
  ownRetry: async () => {
    await reset(1);
    const seen = [];
    for (let n = 1; n <= 5; n += 1) {
      await a.rows(claim());
      seen.push([(await a.run(retryChecked(n))).count, (await job()).status]);
    }
    return seen;
  },
  // 끝난 작업이 많을 때 되찾기가 쓰는 계획.
  runningIndex: async () => {
    await reset(20_000);
    await watch.rows(`UPDATE job SET status = 'done'`);
    await watch.rows('VACUUM ANALYZE job');
    const plan = async () => (await watch.rows(`EXPLAIN ${RECLAIM()}`)).map((row) => row['QUERY PLAN']).join('\n');
    const before = await plan();
    await watch.rows(`CREATE INDEX job_running ON job (lease_until) WHERE status = 'running'`);
    const after = await plan();
    await watch.rows('DROP INDEX job_running');
    return { before: before.includes('Seq Scan'), after: after.includes('job_running') };
  },
  // 작업 행으로 바꾸기 전의 주문에는 작업이 없어 모두 나온다.
  beforeMove: async () => {
    await watch.rows('TRUNCATE orders, job');
    await watch.rows(`INSERT INTO orders SELECT n, 42, now() - interval '1 hour', now(), 1, 30000, 'paid', 'ORD-' || n FROM generate_series(1, 20) n`);
    return (await watch.rows(statements('빠진 작업과 밀린 작업 찾기')[0])).length;
  },
  attempts: async () => {
    await reset(1);
    const seen = [];
    for (let n = 0; n < 5; n += 1) {
      await a.rows(claim());
      await expire();
      seen.push((await watch.one(RECLAIM())).status);
    }
    return seen;
  },
  // now()는 트랜잭션을 시작한 시각이라, 그 뒤에 지난 기한을 알아보지 못한다.
  oldNow: async () => {
    await reset(1);
    await a.rows(claim());
    await b.rows('BEGIN');
    await b.rows('SELECT now()');
    await watch.rows('UPDATE job SET lease_until = clock_timestamp()');
    const counts = { open: (await b.run(RECLAIM())).count };
    await b.rows('SAVEPOINT s');
    counts.clock = (await b.run(RECLAIM().replace('now()', 'clock_timestamp()'))).count;
    await b.rows('ROLLBACK');
    return { ...counts, fresh: (await b.run(RECLAIM())).count };
  },
  notify: async () => {
    const heard = [];
    const listen = async (worker) => { worker.client.on('notification', ({ payload }) => heard.push(`${worker.name}:${payload}`)); await worker.rows('LISTEN job_ready'); };
    await listen(a);
    const send = async (payload, end) => {
      await watch.rows('BEGIN');
      await watch.rows(`SELECT pg_notify('job_ready', $1)`, [payload]);
      const before = heard.length;
      await a.rows('SELECT 1');
      const early = heard.length - before;
      await watch.rows(end);
      await a.rows('SELECT 1');
      return early;
    };
    const early = [await send('롤백', 'ROLLBACK'), await send('커밋', 'COMMIT')];
    await waitUntil(() => heard.length >= 1, '알림');
    await listen(b);
    await b.rows('SELECT 1');
    return { early, heard };
  },
  diagnose: async () => {
    await reset(3);
    await watch.rows('TRUNCATE orders');
    await watch.rows(`INSERT INTO orders SELECT n, 42, now() - interval '1 hour', now(), 1, 30000, 'paid', 'ORD-' || n FROM generate_series(1, 4) n`);
    const [missing, status] = statements('빠진 작업과 밀린 작업 찾기');
    const lost = (await watch.rows(missing)).map((row) => Number(row.id));
    await watch.rows(`INSERT INTO job (kind, order_id) VALUES ('order-mail', 4)`);
    const none = await watch.rows(missing);
    await a.rows(claim());
    const healthy = await watch.rows(status);
    await expire();
    return { lost, none, healthy, stuck: await watch.rows(status) };
  },
};
const [name] = process.argv.slice(2);
report(await SCENES[name]());
process.exit(0);
