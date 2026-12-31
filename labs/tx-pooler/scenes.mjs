// node scenes.mjs <장면>. 마지막 줄에 결과를 JSON으로 적는다. 포트는 lab.test.mjs가 띄운 PgBouncer의 것이다.
import { pg, report, session, sleep, waitUntil } from '../tx-common/session.mjs';
import { DataSource, openDataSource } from '../tx-common/orm.mjs';
import { codeOf, evaluate } from './book.mjs';

const PORT = { direct: 5432, one: 6401, two: 6402, ignore: 6403, track: 6404, whole: 6405, capped: 6406, options: 6407, book: 6408, five: 6409, reset: 6410 };
const LIMIT = '1s';
const open = (where, config = {}) => session('client', { user: 'plain', port: PORT[where], ...config });
const limitOf = async (s) => (await s.one('SHOW statement_timeout')).statement_timeout;
const pidOf = async (s) => (await s.one('SELECT pg_backend_pid() AS pid')).pid;
// 1초 제한이 있으면 57014로 끝난다.
const longQuery = async (s) => (await s.run('SELECT 1 FROM pg_sleep(1.5)')).code ?? '끝남';
const seen = async (s) => ({ limit: await limitOf(s), query: await longQuery(s) });
const tryOpen = async (where, config) => {
  try {
    const s = await open(where, config);
    const result = await seen(s);
    await s.end();
    return result;
  } catch (error) {
    if (!error.code) throw error;
    return { code: error.code, message: error.message };
  }
};
// PgBouncer의 관리용 DB. 보통의 질의만 받으므로 session()을 쓰지 않는다.
const console_ = async (where) => {
  const client = new pg.Client({ port: PORT[where], database: 'pgbouncer' });
  await client.connect();
  return { run: async (command) => (await client.query(command)).rows, end: () => client.end() };
};
const poolOf = async (panel, user) => {
  const { cl_active: active, cl_waiting: waiting } = (await panel.run('SHOW POOLS')).find((row) => row.user === user);
  return { active: Number(active), waiting: Number(waiting) };
};
// 트랜잭션을 연 채 쥐고 있어 다른 쪽이 다른 DB 연결을 받게 한다.
const hold = async (s) => { await s.rows('BEGIN'); return pidOf(s); };

const scenes = {
  // 앱 연결 20개가 DB 연결 2개를 나눠 쓴다.
  async share() {
    const clients = await Promise.all(Array.from({ length: 20 }, () => open('two')));
    const pids = await Promise.all(clients.map(async (s) => {
      await s.rows('BEGIN');
      const pid = await pidOf(s);
      await s.rows('COMMIT');
      return pid;
    }));
    return { clients: clients.length, finished: pids.length, servers: new Set(pids).size };
  },
  // 같은 앱 연결이라도 트랜잭션마다 다른 DB 연결을 받을 수 있다.
  async moves() {
    const [a, b] = [await open('two'), await open('two')];
    const first = await hold(a);
    const same = (await pidOf(a)) === first;
    await a.rows('COMMIT');
    const other = await hold(b);
    const second = other === first ? await hold(a) : null;
    return { same, moved: second !== null && second !== first };
  },
  // 세션 단위면 앞 앱이 끊을 때까지 뒤의 앱이 기다린다.
  async sessionMode() {
    const a = await open('whole');
    await a.rows(`SET statement_timeout = '${LIMIT}'`);
    const joining = open('whole');
    const panel = await console_('whole');
    const waiting = await waitUntil(async () => (await poolOf(panel, 'plain')).waiting === 1, '세션 단위의 대기');
    await a.end();
    const b = await joining;
    return { waiting, limit: await limitOf(b) };
  },

  async leakOne() {
    const [a, b] = [await open('one'), await open('one')];
    const before = await seen(b);
    await a.rows(`SET statement_timeout = '${LIMIT}'`);
    const other = await seen(b);
    await a.end();
    const later = await open('one');
    const result = { before, other, later: await seen(later) };
    await later.rows('RESET statement_timeout');
    return result;
  },
  async leakTwo() {
    const [a, b] = [await open('two'), await open('two')];
    await a.rows(`SET statement_timeout = '${LIMIT}'`);
    await hold(b);
    const result = { b: await limitOf(b), a: await seen(a) };
    await b.rows('RESET statement_timeout');
    await b.rows('COMMIT');
    return result;
  },
  // BEGIN 안의 SET도 커밋하면 남고 롤백하면 사라진다.
  async inside() {
    const [a, b] = [await open('one'), await open('one')];
    const result = {};
    for (const end of ['COMMIT', 'ROLLBACK']) {
      await a.rows('BEGIN');
      await a.rows(`SET statement_timeout = '${LIMIT}'`);
      await a.rows(end);
      result[end] = await limitOf(b);
      await b.rows('RESET statement_timeout');
    }
    return result;
  },
  // 돌려받을 때마다 초기화하면 남에게 새지 않지만 건 쪽도 잃는다.
  async reset() {
    const result = {};
    for (const where of ['one', 'reset']) {
      const [a, b] = [await open(where), await open(where)];
      await a.rows(`SET statement_timeout = '${LIMIT}'`);
      result[where] = [await limitOf(a), await limitOf(b)];
      await a.rows('RESET statement_timeout');
    }
    return result;
  },
  // DB 연결 5개 가운데 하나에 설정을 남기고, 차례로 물을 때와 동시에 열고 물을 때를 견준다.
  async lookAll() {
    const sql = codeOf('지금 받은 DB 연결의 제한과 출처');
    const clients = await Promise.all(Array.from({ length: 5 }, () => open('five')));
    const begin = () => Promise.all(clients.map((s) => s.rows('BEGIN')));
    const summary = (rows) => ({ connections: new Set(rows.map((row) => row.pg_backend_pid)).size, leaked: rows.filter((row) => row.source === 'session').length });
    await begin();
    await clients[0].rows(`SET statement_timeout = '${LIMIT}'`);
    for (const s of clients) await s.rows('COMMIT');
    const inTurn = [];
    for (let i = 0; i < 20; i += 1) inTurn.push(await clients[i % 2].one(sql));
    const panel = await console_('five');
    const { sv_idle: idle } = (await panel.run('SHOW POOLS')).find((row) => row.user === 'plain');
    await begin();
    const together = await Promise.all(clients.map((s) => s.one(sql)));
    await Promise.all(clients.map((s) => s.rows('ROLLBACK')));
    return { inTurn: summary(inTurn), idle: Number(idle), together: summary(together) };
  },
  async local() {
    const [a, b] = [await open('one'), await open('one')];
    const result = {};
    for (const [name, sql] of [['SET LOCAL', `SET LOCAL statement_timeout = '${LIMIT}'`], ['set_config', `SELECT set_config('statement_timeout', '${LIMIT}', true)`]]) {
      for (const end of ['COMMIT', 'ROLLBACK']) {
        await a.rows('BEGIN');
        await a.rows(sql);
        const inside = await limitOf(a);
        await a.rows(end);
        result[`${name} ${end}`] = { inside, after: await limitOf(b) };
      }
    }
    return result;
  },
  async tracked() {
    const [a, b] = [await open('one'), await open('one')];
    const zone = async (s) => (await s.one('SHOW TimeZone')).TimeZone;
    const before = await zone(b);
    await a.rows(`SET TimeZone = 'Asia/Seoul'`);
    return { a: await zone(a), kept: (await zone(b)) === before };
  },

  async startup() {
    const limit = { statement_timeout: 1000 };
    const others = {};
    for (const config of [{ lock_timeout: 1000 }, { idle_in_transaction_session_timeout: 1000 }, { options: '-c statement_timeout=1000' }])
      others[Object.keys(config)[0]] = await tryOpen('one', config);
    return {
      direct: await tryOpen('direct', limit), none: await tryOpen('one', limit),
      ignore: await tryOpen('ignore', limit), ignoredOptions: await tryOpen('options', { options: '-c statement_timeout=1000' }), others,
    };
  },
  // 제한이 다른 둘이 DB 연결 하나를 번갈아 쓴다.
  async track() {
    const alone = await tryOpen('track', { statement_timeout: 1000 });
    const [one, two] = [await open('track', { statement_timeout: 1000 }), await open('track', { statement_timeout: 2000 })];
    const rounds = [];
    for (let i = 0; i < 3; i += 1) rounds.push([await limitOf(one), await limitOf(two)]);
    return { alone, rounds };
  },
  async role() {
    const admin = await session('admin');
    const before = await open('one', { user: 'shop_batch' });
    const start = await limitOf(before);
    await admin.rows(`ALTER ROLE shop_batch SET statement_timeout = '${LIMIT}'`);
    const joined = await open('one', { user: 'shop_batch' });
    const stale = [await seen(before), await seen(joined)];
    const panel = await console_('one');
    await panel.run('RECONNECT');
    const app = await open('one', { user: 'shop_app' });
    return {
      start, stale, reconnected: await seen(before), app: await limitOf(app),
      separate: (await pidOf(app)) !== (await pidOf(before)),
      ignored: await tryOpen('ignore', { user: 'shop_batch', statement_timeout: 3000 }),
    };
  },
  // 역할마다 DB 연결이 따로 생기고, max_db_connections가 합을 묶는다.
  async roles() {
    const watch = await session('watch');
    const count = async () => Object.fromEntries((await watch.rows(
      `SELECT usename, count(*)::int AS n FROM pg_stat_activity WHERE usename IN ('shop_app', 'shop_batch') GROUP BY 1 ORDER BY 1`)).map(({ usename, n }) => [usename, n]));
    const closed = () => waitUntil(async () => Object.keys(await count()).length === 0, '역할의 연결 닫힘');
    // 앞 장면이 다른 PgBouncer에 남긴 연결을 먼저 닫는다.
    for (const where of ['one', 'ignore', 'two', 'capped']) await (await console_(where)).run('RECONNECT');
    await closed();
    const result = {};
    for (const where of ['two', 'capped']) {
      const panel = await console_(where);
      const clients = [];
      for (const user of ['shop_app', 'shop_batch']) for (let i = 0; i < 3; i += 1) clients.push(new pg.Client({ user, port: PORT[where] }));
      const work = clients.map(async (client) => { await client.connect(); await client.query('BEGIN'); await client.query('SELECT 1'); });
      const total = where === 'two' ? 4 : 3;
      await waitUntil(async () => Object.values(await count()).reduce((sum, n) => sum + n, 0) >= total, `${where}의 연결`);
      await sleep(500);
      result[where] = await count();
      clients.forEach((client) => { client.on('error', () => {}); client.connection.stream.destroy(); });
      work.forEach((promise) => promise.catch(() => {}));
      await waitUntil(async () => (await watch.one(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename LIKE 'shop%' AND state <> 'idle'`)).n === 0, '정리');
      await panel.run('RECONNECT');
      await panel.end();
      await closed();
    }
    return result;
  },

  // 앱의 풀은 여유가 있는데 중계에서 기다린다.
  async waiting() {
    const [panel, watch] = [await console_('two'), await session('watch')];
    const pool = new pg.Pool({ user: 'plain', port: PORT.two, max: 5 });
    const clients = await Promise.all(Array.from({ length: 5 }, () => pool.connect()));
    const begun = clients.map((client) => client.query('BEGIN'));
    await waitUntil(async () => (await poolOf(panel, 'plain')).waiting === 3, '중계의 대기');
    const lock = await watch.one(`SELECT count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS lock,
      count(*) FILTER (WHERE state = 'idle in transaction')::int AS open FROM pg_stat_activity WHERE usename = 'plain'`);
    const result = { app: pool.waitingCount, pooler: await poolOf(panel, 'plain'), db: lock };
    for (const [i, client] of clients.entries()) { await begun[i]; await client.query('COMMIT'); }
    return result;
  },

  async advisory() {
    const [a, b] = [await open('one'), await open('one')];
    const tryLock = async (s) => (await s.one('SELECT pg_try_advisory_lock(7) AS got')).got;
    const both = [await tryLock(a), await tryLock(b)];
    await a.rows('SELECT pg_advisory_unlock_all()');
    const [c, d] = [await open('two'), await open('two')];
    await tryLock(c);
    await hold(d);
    const unlocked = (await c.one('SELECT pg_advisory_unlock(7) AS done')).done;
    await d.rows('SELECT pg_advisory_unlock_all()');
    await d.rows('COMMIT');
    await c.rows('BEGIN');
    const inTransaction = [(await c.one('SELECT pg_try_advisory_xact_lock(8) AS got')).got, (await d.one('SELECT pg_try_advisory_xact_lock(8) AS got')).got];
    await c.rows('COMMIT');
    inTransaction.push((await d.one('SELECT pg_try_advisory_xact_lock(8) AS got')).got);
    return { both, unlocked, inTransaction };
  },
  async listen() {
    const heard = async (where) => {
      const [a, b] = [await open(where), await open(where)];
      let count = 0;
      a.client.on('notification', () => { count += 1; });
      await a.rows('LISTEN orders');
      await b.rows(`NOTIFY orders, '1'`);
      await sleep(500);
      return count;
    };
    return { direct: await heard('direct'), pooled: await heard('two') };
  },
  async prepared() {
    const [a, b] = [await open('two'), await open('two')];
    const named = { name: 'by-id', text: 'SELECT $1::int + 1 AS n' };
    const first = (await a.client.query({ ...named, values: [1] })).rows[0].n;
    await a.rows('PREPARE plan_a AS SELECT 1');
    await a.rows('CREATE TEMP TABLE cart (id int)');
    await hold(b);
    const result = { first, protocol: (await a.client.query({ ...named, values: [2] })).rows[0].n, sql: (await a.run('EXECUTE plan_a')).code, temp: (await a.run('SELECT * FROM cart')).code };
    await b.rows('COMMIT');
    return result;
  },
  // 원고의 SQL로 제한이 어디서 왔는지 본다. shop_batch의 역할에 제한이 있어야 한다.
  async source() {
    const sql = codeOf('지금 받은 DB 연결의 제한과 출처');
    const [a, b, batch, direct] = [await open('one'), await open('one'), await open('one', { user: 'shop_batch' }), await open('direct', { statement_timeout: 1000 })];
    const ask = async (s) => { const { setting, source } = await s.one(sql); return [setting, source]; };
    const result = { none: await ask(b), role: await ask(batch), direct: await ask(direct) };
    await a.rows(`SET statement_timeout = '${LIMIT}'`);
    result.leaked = await ask(b);
    await a.rows('RESET statement_timeout');
    return result;
  },
  // 원고의 PgBouncer 설정, 역할의 제한, SET LOCAL, 거절되는 연결 설정.
  async book() {
    const direct = await session('admin');
    await direct.client.query(codeOf('웹과 배치의 역할에 제한 걸기'));
    const panel = await console_('book');
    const config = Object.fromEntries((await panel.run('SHOW CONFIG')).map(({ key, value }) => [key, value]));
    for (const command of codeOf('관리용 DB에서 연결 새로 만들기').split('\n')) await panel.run(command);
    const limits = {};
    for (const user of ['shop_app', 'shop_batch']) limits[user] = await limitOf(await open('book', { user, database: 'shop' }));
    const pools = (await panel.run(codeOf('관리용 DB에서 줄 보기'))).find((row) => row.user === 'shop_app');
    const { db } = await openDataSource({ entities: [], port: PORT.book, username: 'shop_app', database: 'shop', poolSize: 1 });
    const report_ = await evaluate(codeOf('이 트랜잭션에서만 제한 늘리기').replace('await db', 'return db'), { db, salesReport: 'SHOW statement_timeout' });
    const after = await db.query('SHOW statement_timeout');
    const batch = await open('book', { user: 'shop_batch', database: 'shop' });
    const stopped = (await batch.run('SELECT 1 FROM pg_sleep(7)')).code;
    const refused = await evaluate(`return ${codeOf('중계를 거치면 거절되는 설정').replace(/;$/, '')}`, { DataSource, process: { env: { DATABASE_URL: `postgres://shop_batch@127.0.0.1:${PORT.book}/shop` } } });
    const error = await refused.initialize().catch(({ code, message }) => ({ code, message }));
    return {
      config: { mode: config.pool_mode, size: config.default_pool_size, clients: config.max_client_conn, databaseLimit: config.max_db_connections, wait: config.query_wait_timeout, prepared: config.max_prepared_statements },
      limits, pools: ['cl_waiting', 'maxwait'].map((key) => key in pools), stopped, inside: report_[0].statement_timeout, after: after[0].statement_timeout, error: { code: error.code, message: error.message },
    };
  },
  async typeorm() {
    const { db } = await openDataSource({ entities: [], port: PORT.two, username: 'plain', applicationName: 'shop-api', poolSize: 5 });
    const level = await db.transaction('REPEATABLE READ', async (m) => (await m.query('SHOW transaction_isolation'))[0].transaction_isolation);
    return { level };
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
