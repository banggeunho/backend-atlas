// node scenes.mjs <장면>. 마지막 줄에 결과를 JSON으로 적는다.
import { pg, report, session, sleep, waitUntil } from '../tx-common/session.mjs';
import { openDataSource } from '../tx-common/orm.mjs';
import { codeOf, evaluate } from './book.mjs';

const TAKE = 'UPDATE stock SET quantity = quantity - 1 WHERE product_id = $1';
const gate = () => {
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return { opened, open };
};
const settle = async (jobs) => (await Promise.allSettled(jobs)).map(({ reason }) => reason?.code ?? reason?.message ?? null);
const openShop = (options) => openDataSource({ entities: [], username: 'shop_app', applicationName: 'shop', ...options });

// 앱의 풀과 DB의 세션을 같은 때에 센다.
const countStates = async (watch) => watch.one(`
  SELECT count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS lock,
         count(*) FILTER (WHERE state = 'idle in transaction')::int AS open,
         count(*)::int AS total
  FROM pg_stat_activity WHERE application_name = 'shop'`);

const queueOf = async (watch, poolSize, { sameRow }) => {
  const { db, pool } = await openShop({ poolSize });
  const { opened, open } = gate();
  const jobs = Array.from({ length: 20 }, (_, i) => db.transaction(async (manager) => {
    await manager.query(TAKE, [sameRow ? 1 : i + 1]);
    await opened;
  }));
  const expectLock = sameRow ? poolSize - 1 : 0;
  await waitUntil(async () => {
    const now = await countStates(watch);
    return now.lock === expectLock && now.lock + now.open === poolSize;
  }, `풀 ${poolSize}의 대기`);
  const seen = { ...(await countStates(watch)), waiting: pool.waitingCount, poolTotal: pool.totalCount };
  open();
  const errors = await settle(jobs);
  await db.destroy();
  return { ...seen, failed: errors.filter(Boolean).length };
};

const queues = (options) => async () => {
  const watch = await session('watch');
  const result = {};
  for (const size of [2, 5, 10]) result[size] = await queueOf(watch, size, options);
  return { result, stock: await watch.one('SELECT quantity FROM stock WHERE product_id = 1') };
};

// 트랜잭션을 연 채 주입받은 객체로 한 번 더 조회한다. id마다 다른 행이라 락은 겹치지 않는다.
// beforeSecond는 첫 연결을 쥔 뒤 둘째 연결을 빌리기 전에 기다릴 것이다.
const nested = (db, beforeSecond) => (_, i) => evaluate(codeOf('연결을 둘씩 쓰는 코드'), {
  db, item: i + 1, take: async (manager, item) => { await manager.query(TAKE, [item]); await beforeSecond(i); } });

const nestedOnce = async (watch, count, options = {}, beforeSecond = () => {}) => {
  const { db, pool } = await openShop({ poolSize: 5, ...options });
  let done = 0;
  const jobs = Array.from({ length: count }, nested(db, beforeSecond)).map((job) => job.then(() => { done += 1; }));
  const stuck = async () => pool.waitingCount === count && (await countStates(watch)).open === count;
  await Promise.race([Promise.allSettled(jobs), waitUntil(stuck, '풀이 멈춤').catch(() => {})]);
  // 멈춘 것처럼 보인 뒤에도 스스로 풀리지 않는지 1초를 더 본다.
  if (done < count && !options.connectTimeoutMS) await sleep(1000);
  const failed = done < count ? null : (await settle(jobs)).filter(Boolean).length;
  const seen = { done, waiting: pool.waitingCount, ...(await countStates(watch)) };
  if (options.connectTimeoutMS) return { seen, errors: await settle(jobs), waitingAfter: pool.waitingCount };
  return { seen, failed };
};

const connectMany = async (count, user) => {
  const opened = [];
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    const client = new pg.Client({ user, application_name: `shop-${Math.floor(i / 10) + 1}` });
    client.on('error', () => {});
    try { await client.connect(); opened.push(client); } catch (error) { codes.push({ code: error.code, message: error.message }); }
  }
  return { opened, codes };
};

const scenes = {
  sameRow: queues({ sameRow: true }),
  otherRows: queues({ sameRow: false }),
  async nestedFour() { return nestedOnce(await session('watch'), 4); },
  async nestedFive() { return nestedOnce(await session('watch'), 5); },
  async nestedTimeout() { return nestedOnce(await session('watch'), 5, { connectTimeoutMS: 500 }); },

  // 다섯 건이 모두 첫 연결을 쥔 뒤, 둘째 연결을 0.1초씩 어긋나게 기다리기 시작한다.
  async nestedStaggered() {
    const { opened, open } = gate();
    let holding = 0;
    const beforeSecond = async (i) => {
      holding += 1;
      if (holding === 5) open();
      await opened;
      await sleep(i * 100);
    };
    const { db, pool } = await openShop({ poolSize: 5, connectTimeoutMS: 1000 });
    const errors = await settle(Array.from({ length: 5 }, nested(db, beforeSecond)));
    return { errors, waitingAfter: pool.waitingCount };
  },
  // 앞의 요청이 끝난 뒤에 온 다섯째는 멈추지 않는다.
  async nestedOneByOne() {
    const { db } = await openShop({ poolSize: 5 });
    const errors = [];
    for (let i = 0; i < 5; i += 1) errors.push(...await settle([nested(db, () => {})(null, i)]));
    return { errors };
  },
  // 관리자가 쥔 연결만큼 일반 계정의 몫이 줄어든다.
  async limitWithAdmin() {
    await session('admin');
    const { opened, codes } = await connectMany(40, 'shop_app');
    return { opened: opened.length, refused: codes.length };
  },

  async limit() {
    const { opened, codes } = await connectMany(40, 'shop_app');
    const newServer = await openShop({ poolSize: 10 }).then(() => null, ({ code }) => code);
    const admin = await session('admin');
    const [{ usable }] = await admin.rows(codeOf('일반 계정이 쓸 수 있는 연결'));
    const rows = await admin.rows(codeOf('누가 연결을 몇 개 쥐었나'));
    return { opened: opened.length, codes, newServer, usable: Number(usable), rows };
  },

  // 한도 셋은 코드가 모두 53300이고 메시지만 다르다.
  async limitKinds() {
    const admin = await session('admin');
    const refusedBy = async (on, off) => {
      await admin.rows(on);
      const { opened, codes } = await connectMany(2, 'shop_app');
      await Promise.all(opened.map((client) => client.end()));
      await admin.rows(off);
      return codes;
    };
    return {
      role: await refusedBy('ALTER ROLE shop_app CONNECTION LIMIT 1', 'ALTER ROLE shop_app CONNECTION LIMIT -1'),
      database: await refusedBy('ALTER DATABASE postgres CONNECTION LIMIT 0', 'ALTER DATABASE postgres CONNECTION LIMIT -1'),
      server: (await connectMany(40, 'shop_app')).codes.slice(0, 1),
    };
  },

  // 같은 조회를 권한이 없을 때와 있을 때 견준다.
  async permission() {
    await connectMany(3, 'shop_app');
    const [admin, worker] = [await session('admin'), await session('worker', { user: 'shop_worker' })];
    const users = async () => (await worker.rows(codeOf('누가 연결을 몇 개 쥐었나'))).map(({ usename }) => usename).sort();
    const without = await users();
    await admin.rows('GRANT pg_read_all_stats TO shop_worker');
    return { without, granted: await users() };
  },

  async options() {
    const { db, pool } = await openShop(await evaluate(`return ${codeOf('TypeORM의 풀 설정').replace(/^new DataSource\(|\);?$/g, '')}`, { process }));
    const { max, connectionTimeoutMillis } = pool.options;
    const defaults = new pg.Pool().options;
    const idleTimeout = defaults.idleTimeoutMillis;
    const numbers = await evaluate(`${codeOf('TypeORM 1.1.4에서 풀의 상태 읽기')}\nreturn { totalCount, idleCount, waitingCount };`, { db });
    return { max, connectionTimeoutMillis, defaultMax: defaults.max, defaultTimeout: defaults.connectionTimeoutMillis ?? null, idleTimeout, numbers };
  },
};

report(await scenes[process.argv[2]]());
process.exit(0);
