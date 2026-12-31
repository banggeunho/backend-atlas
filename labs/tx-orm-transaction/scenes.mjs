// 장면 하나를 실행하고 결과를 JSON 한 줄로 적는다. 사용: node scenes.mjs <장면>
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mock } from 'node:test';
import { DataSource, EntitySchema, openDataSource, typeorm } from '../tx-common/orm.mjs';
import { outcome, report, session, sleep, waitBlocked, waitUntil } from '../tx-common/session.mjs';
import * as book from './book.mjs';

const POOL = 5;
class Stock {} class Order {} class StockLog {} class Coupon {}
const column = (name, type, more = {}) => ({ name, type, ...more });
const entities = [
  new EntitySchema({ name: 'Stock', target: Stock, tableName: 'stock', columns: {
    productId: column('product_id', 'bigint', { primary: true }), quantity: column('quantity', 'int') } }),
  new EntitySchema({ name: 'Order', target: Order, tableName: 'orders', columns: {
    id: column('id', 'bigint', { primary: true }), customerId: column('customer_id', 'bigint'), createdAt: column('created_at', 'timestamptz'),
    updatedAt: column('updated_at', 'timestamptz'), sellerId: column('seller_id', 'int'), totalAmount: column('total_amount', 'int'),
    status: column('status', 'text'), orderNo: column('order_no', 'text') } }),
  new EntitySchema({ name: 'StockLog', target: StockLog, tableName: 'stock_log', columns: {
    id: column('id', 'bigint', { primary: true, generated: 'increment' }), productId: column('product_id', 'bigint'), change: column('change', 'int') } }),
  new EntitySchema({ name: 'Coupon', target: Coupon, tableName: 'coupon', columns: {
    code: column('code', 'text', { primary: true }), usedAt: column('used_at', 'timestamptz', { nullable: true }) } }),
];
const scope = { Stock, Order, StockLog, Coupon, MoreThanOrEqual: typeorm.MoreThanOrEqual };
const item = { productId: 7, quantity: 1 };
const now = new Date();
const orderOf = (id, totalAmount = 10_000) =>
  ({ id, customerId: 1, createdAt: now, updatedAt: now, sellerId: 1, totalAmount, status: 'pending', orderNo: `ORD-${id}` });
const BAD = orderOf(1, -2000);

const watch = await session('watch');
const { db, sent, pool } = await openDataSource({ entities, poolSize: POOL, applicationName: 'app', extra: { lock_timeout: 2500 } });
const reset = async () => {
  await watch.rows('TRUNCATE orders, stock_log');
  await watch.rows('INSERT INTO stock (product_id, updated_at, warehouse_id, quantity) VALUES (7, now(), 1, 10) ON CONFLICT DO NOTHING');
  await watch.rows('UPDATE stock SET quantity = 10');
  sent.length = 0;
};
const state = async () => watch.one(`SELECT (SELECT quantity FROM stock WHERE product_id = 7) AS stock,
  (SELECT count(*)::int FROM orders) AS orders, (SELECT count(*)::int FROM stock_log) AS logs`);
const failure = (promise) => promise.then(() => null, (e) => ({ type: e.constructor.name, code: e.code ?? null, message: e.message }));
const pidOf = async (target) => (await target.query('SELECT pg_backend_pid() AS pid'))[0].pid;
const activity = (pid) => watch.one(`SELECT state, wait_event_type AS wait_type, pg_blocking_pids(pid) AS blockers,
  (SELECT count(*)::int FROM pg_locks l WHERE l.pid = a.pid AND l.locktype = 'transactionid') AS xids FROM pg_stat_activity a WHERE pid = $1`, [pid]);
const settled = () => waitUntil(async () => (await watch.one(
  `SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = 'app' AND state <> 'idle'`)).n === 0, '앱의 연결이 모두 쉼');
// 보낸 SQL을 연결 1, 2…로 바꿔 적는다.
const lines = () => {
  const names = new Map();
  return sent.map(({ pid, text, failed }) => {
    if (!names.has(pid)) names.set(pid, names.size + 1);
    return `${names.get(pid)} ${text.replace(/"/g, '').split(' ').slice(0, 2).join(' ')}${failed ? ` ${failed}` : ''}`;
  });
};
const servicesOf = ({ StockService, OrderService, CouponService }, source = db) =>
  new OrderService(source, new StockService(source.getRepository(Stock)), CouponService && new CouponService());
const injected = () => servicesOf(book.injectedServices(scope));
const passed = (options) => servicesOf(book.passedServices(scope, options));
const parallel = (options) => servicesOf(book.parallelServices(scope, options));
// atRolledBack은 ROLLBACK의 답을 받아 연결을 돌려주기 직전까지 보낸 SQL이다.
const place = async (orders, order, code) => {
  let atRolledBack;
  const subscriber = { afterTransactionRollback: () => { atRolledBack = lines(); } };
  db.subscribers.push(subscriber);
  const works = [[orders.stock, 'take'], [orders.coupons, 'check']].filter(([service]) => service).map(([service, name]) => mock.method(service, name));
  const error = await failure(orders.place(order, item, code));
  // 함께 시작한 일이 모두 끝난 뒤에 값을 읽는다.
  await Promise.allSettled(works.flatMap((work) => work.mock.calls.map((call) => call.result)));
  await settled();
  db.subscribers.splice(db.subscribers.indexOf(subscriber), 1);
  return { error, ...(await state()), atRolledBack, sent: lines() };
};

// 재고 조회의 답을 받은 뒤, 차감하기 전에 다른 요청이 끼어든다.
const interruptedDb = (interrupt) => ({
  getRepository: (target) => db.getRepository(target),
  transaction: (work) => db.transaction((m) => work(new Proxy(m, { get(target, key) {
    if (key !== 'findOneByOrFail') return typeof target[key] === 'function' ? target[key].bind(target) : target[key];
    return async (entity, where) => {
      const found = await target.findOneByOrFail(entity, where);
      if (entity === Stock) await interrupt();
      return found;
    };
  } }))),
});
const interrupted = async (sql, options) => {
  await reset();
  const orders = servicesOf(book.parallelServices(scope, { sequential: true, ...options }), interruptedDb(() => watch.rows(sql)));
  return place(orders, orderOf(1), 'NEW');
};

// 한 갈래는 실패하는 INSERT를 보내고, 다른 갈래는 앱에서 다른 일을 기다린 뒤 재고를 줄인다.
const dbErrorWhile = async (untilOtherWorkEnds) => {
  let late;
  const error = await failure(db.transaction(async (m) => {
    const slow = async () => { await untilOtherWorkEnds(m); await m.decrement(Stock, { productId: 7 }, 'quantity', 1); };
    late = failure(slow());
    await Promise.all([m.insert(Order, BAD), late.then((e) => { if (e) throw e; })]);
  }));
  const lateError = await late;
  await settled();
  return { error, late: lateError, ...(await state()), sent: lines() };
};
const rolledBack = () => sent.some((s) => s.text === 'ROLLBACK');

// 정리를 빠뜨린 QueryRunner. fail은 앱 오류나 DB 오류를 낸다.
const leave = async (fail, { release }) => {
  const runner = db.createQueryRunner();
  await runner.startTransaction();
  const pid = await pidOf(runner);
  await runner.manager.decrement(Stock, { productId: 7 }, 'quantity', 1);
  await failure(fail(runner.manager));
  if (release) await runner.release();
  return { runner, pid };
};
const appError = async () => { throw new Error('앱의 검사 실패'); };
const dbError = (m) => m.insert(Order, BAD);
const tryUpdate = () => outcome(watch.client.query(`UPDATE stock SET quantity = quantity WHERE product_id = 7`));
const closeLeft = async ({ runner }) => { await runner.rollbackTransaction(); await runner.release(); };

const scenes = {
  async which() {
    await reset();
    const custom = db.getRepository(Stock).extend({ pid() { return pidOf(this); } });
    const same = {};
    await failure(db.transaction(async (m) => {
      const mine = await pidOf(m);
      const check = async (label, pid) => { same[label] = (await pid) === mine; };
      await check('manager', pidOf(m));
      await check('manager.getRepository', pidOf(m.getRepository(Stock)));
      await check('manager.withRepository', m.withRepository(custom).pid());
      await check('injected', custom.pid());
      await check('dataSource', pidOf(db));
      throw new Error('되돌림');
    }));
    return same;
  },
  async injected() { await reset(); return place(injected(), BAD); },
  async injectedOk() { await reset(); return place(injected(), orderOf(1)); },
  async passed() { await reset(); return place(passed(), BAD); },
  async passedOk() { await reset(); return place(passed(), orderOf(1)); },
  async passedShort() { await reset(); await watch.rows('UPDATE stock SET quantity = 0'); return place(passed(), orderOf(1)); },
  async passedMissing() { await reset(); return { error: await failure(passed().place(orderOf(1), { productId: 99, quantity: 1 })), ...(await state()) }; },
  async logOutside() { await reset(); return place(passed({ logOutside: true }), BAD); },
  async parallel() {
    const results = [];
    for (let i = 0; i < 20; i += 1) { await reset(); results.push(await place(parallel(), orderOf(1), 'USED')); }
    return results;
  },
  // 겹쳐 보낸 수에 따라 pg의 경고가 나오는지
  async overlapWarning() {
    const warned = [];
    process.on('warning', (w) => { if (/already executing/.test(w.message)) warned.push(w.message); });
    const together = async (n) => {
      await db.transaction((m) => Promise.all(Array.from({ length: n }, () => m.query('SELECT 1'))));
      await sleep(20);
      return warned.length;
    };
    return { two: await together(2), three: await together(3) };
  },
  // 재고 갈래의 조회를 테이블 락으로 멈추고, ROLLBACK을 보낸 것을 확인한 뒤 푼다.
  async parallelOrdered() {
    await reset();
    await watch.rows('BEGIN'); await watch.rows('LOCK TABLE stock IN ACCESS EXCLUSIVE MODE');
    const orders = parallel();
    let late;
    const take = orders.stock.take;
    orders.stock.take = (...args) => { const taking = take(...args); late = failure(taking); return taking; };
    const failed = failure(orders.place(orderOf(1), item, 'USED'));
    await waitUntil(rolledBack, 'ROLLBACK을 보냄');
    const atRollback = lines();
    await watch.rows('COMMIT');
    const error = await failed;
    await settled();
    return { error, late: await late, atRollback, ...(await state()), sent: lines() };
  },
  // 재고 갈래를 먼저 적으면 재고는 되돌아가고 이력만 남는다.
  async parallelReversed() { await reset(); return place(parallel({ reversed: true }), orderOf(1), 'USED'); },
  async parallelOk() { await reset(); return place(parallel(), orderOf(1), 'NEW'); },
  async sequential() { await reset(); return place(parallel({ sequential: true }), orderOf(1), 'USED'); },
  async sequentialOk() { await reset(); return place(parallel({ sequential: true }), orderOf(1), 'NEW'); },
  async interrupted() {
    const results = {};
    for (const [label, sql] of [['deleted', 'DELETE FROM stock WHERE product_id = 7'], ['soldOut', 'UPDATE stock SET quantity = 0 WHERE product_id = 7']]) {
      results[label] = { checked: await interrupted(sql), unchecked: await interrupted(sql, { unchecked: true }) };
    }
    return results;
  },
  // DB의 트리거가 적은 연결 번호를 정답으로 삼아, 원고의 로거가 남긴 요청과 번호를 견준다.
  async sqlLogger() {
    await reset();
    await watch.rows('CREATE TABLE seen (product_id bigint, kind text, pid int)');
    await watch.rows(`CREATE FUNCTION note() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      INSERT INTO seen VALUES (CASE TG_TABLE_NAME WHEN 'orders' THEN (to_jsonb(NEW)->>'id')::bigint ELSE (to_jsonb(NEW)->>'product_id')::bigint END, TG_TABLE_NAME, pg_backend_pid());
      RETURN NEW; END $$`);
    await watch.rows('INSERT INTO stock (product_id, updated_at, warehouse_id, quantity) SELECT n, now(), 1, 10 FROM generate_series(101, 112) n');
    await watch.rows('CREATE TRIGGER t AFTER INSERT ON orders FOR EACH ROW EXECUTE FUNCTION note()');
    await watch.rows('CREATE TRIGGER t AFTER UPDATE ON stock FOR EACH ROW EXECUTE FUNCTION note()');
    const { request, SqlLogger } = book.sqlLogger({ AsyncLocalStorage, SimpleConsoleLogger: typeorm.SimpleConsoleLogger });
    const logged = await openDataSource({ entities, poolSize: POOL, applicationName: 'logged', logging: undefined, logger: new SqlLogger() });
    const attempt = async (services, count) => {
      await watch.rows('TRUNCATE seen, orders');
      const [written, print] = [[], console.log];
      console.log = (...args) => written.push(args);
      const orders = servicesOf(services, logged.db);
      let mostWaiting = 0;
      const jobs = Array.from({ length: count }, (_, i) => request.run(`요청-${101 + i}`, () => orders.place(orderOf(101 + i), { productId: 101 + i, quantity: 1 })));
      const watching = setInterval(() => { mostWaiting = Math.max(mostWaiting, logged.pool.waitingCount); }, 0);
      const errors = (await Promise.all(jobs.map(failure))).filter(Boolean);
      clearInterval(watching);
      console.log = print;
      const seen = await watch.rows('SELECT product_id::int AS id, kind, pid FROM seen');
      const pick = (id, start) => written.find(([who, , sql]) => who === `요청-${id}` && sql.startsWith(start))?.[1];
      const pairs = Array.from({ length: count }, (_, i) => 101 + i).map((id) => ({
        log: [pick(id, 'INSERT INTO "orders"'), pick(id, 'UPDATE "stock"')],
        truth: ['orders', 'stock'].map((kind) => seen.find((s) => s.id === id && s.kind === kind)?.pid),
      }));
      return { errors, mostWaiting, right: pairs.every(({ log, truth }) => log.every((pid, i) => Number.isInteger(pid) && pid === truth[i])),
        same: pairs.filter(({ truth: [a, b] }) => a === b).length };
    };
    const results = { passed: await attempt(book.passedServices(scope), 12), injected: await attempt(book.injectedServices(scope), 4) };
    // 롤백보다 늦은 문장과, 그 연결을 이어서 빌린 다른 요청의 문장을 식별자로 가른다.
    await reset();
    const [records, show] = [[], console.log];
    console.log = (...args) => records.push(args);
    const leaking = servicesOf(book.parallelServices(scope), logged.db);
    const taking = mock.method(leaking.stock, 'take');
    await failure(request.run('실패한 주문', () => leaking.place(orderOf(1), item, 'USED')));
    await Promise.allSettled(taking.mock.calls.map((call) => call.result));
    await request.run('다른 요청', () => logged.db.query('SELECT 1'));
    console.log = show;
    const end = records.findIndex(([, , sql]) => sql === 'ROLLBACK');
    results.afterRollback = records.slice(end + 1).filter(([, pid]) => pid === records[end][1]).map(([who, , sql]) => [who, sql.split(' ')[0]]);
    // 번호를 따로 물은 뒤 다른 요청이 그 연결을 빌리면 저장은 다른 연결로 나간다.
    const repository = logged.db.getRepository(Stock);
    await watch.rows('TRUNCATE seen');
    const print = console.log;
    console.log = () => {};
    const asked = await pidOf(repository);
    const busy = await logged.pool.connect();
    if (busy.processID !== asked) throw new Error('물은 연결을 다시 빌리지 못함');
    await repository.decrement({ productId: 101 }, 'quantity', 1);
    results.askedApart = asked !== (await watch.one('SELECT pid FROM seen')).pid;
    busy.release();
    console.log = print;
    return results;
  },
  async dbErrorTogether() { await reset(); return dbErrorWhile(async () => {}); },
  async dbErrorDuringRollback() { await reset(); return dbErrorWhile(() => new Promise((resolve) => {
    const push = sent.push.bind(sent);
    sent.push = (line) => { const n = push(line); if (line.text === 'ROLLBACK') { sent.push = push; resolve(); } return n; };
  })); },
  async dbErrorAfterRelease() { await reset(); return dbErrorWhile((m) => waitUntil(() => m.queryRunner.isReleased, '반환')); },
  async sameRow() {
    await reset();
    const before = (await watch.one('SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()')).deadlocks;
    let [outer, seen] = [];
    const running = failure(db.transaction(async (m) => {
      outer = await pidOf(m);
      await m.decrement(Stock, { productId: 7 }, 'quantity', 1);
      await db.getRepository(Stock).decrement({ productId: 7 }, 'quantity', 1);
    }));
    const inner = await waitUntil(() => sent.find((s) => s.pid !== outer && /^UPDATE/.test(s.text))?.pid, '둘째 연결');
    await waitBlocked(watch, inner);
    await sleep(1500); // deadlock_timeout(1초)이 지나도 그대로인지 본다
    seen = { outer: await activity(outer), inner: await activity(inner), blockedByOuter: (await activity(inner)).blockers.includes(outer) };
    const error = await running;
    const after = (await watch.one('SELECT deadlocks::int FROM pg_stat_database WHERE datname = current_database()')).deadlocks;
    return { ...seen, error, deadlocks: after - before, ...(await state()) };
  },
  async leftOpen() {
    await reset();
    const left = await leave(appError, { release: false });
    const seen = await activity(left.pid);
    await watch.rows(`SET lock_timeout = '300ms'`);
    const other = await tryUpdate();
    await closeLeft(left);
    return { ...seen, other: other.code ?? 'ok', ...(await state()) };
  },
  async leftAborted() {
    await reset();
    const left = await leave(dbError, { release: false });
    const seen = await activity(left.pid);
    await watch.rows(`SET lock_timeout = '300ms'`);
    const other = await tryUpdate();
    const next = await failure(left.runner.query('SELECT 1'));
    await closeLeft(left);
    return { ...seen, other: other.code ?? 'ok', next: next.code, ...(await state()) };
  },
  async releasedOpen() {
    const results = {};
    const next = async (label, work) => {
      await reset();
      const left = await leave(appError, { release: true });
      const pids = {};
      const error = await failure(work(pids));
      results[label] = { sameConnection: pids.next === left.pid, error: error?.message ?? null, visible: await state(), session: (await activity(left.pid)).state };
      await db.query('ROLLBACK');
      results[label].afterCleanup = await state();
    };
    await next('commit', (pids) => db.transaction(async (m) => { pids.next = await pidOf(m); await m.insert(Order, orderOf(2)); }));
    await next('rollback', (pids) => db.transaction(async (m) => { pids.next = await pidOf(m); throw new Error('다음 주문도 실패'); }));
    await next('single', async (pids) => { pids.next = await pidOf(db); await db.getRepository(Order).insert(orderOf(2)); });
    return results;
  },
  async releasedAborted() {
    await reset();
    await leave(dbError, { release: true });
    const first = await failure(db.getRepository(Order).insert(orderOf(2)));
    const second = await failure(db.transaction((m) => m.insert(Order, orderOf(3))));
    const third = await failure(db.transaction((m) => m.insert(Order, orderOf(4))));
    return { first: first?.code, second: second?.code, third, ...(await state()) };
  },
  async notReleased() {
    await reset();
    const runners = [];
    for (let i = 0; i < POOL; i += 1) {
      const runner = db.createQueryRunner();
      await runner.startTransaction(); await runner.rollbackTransaction();
      runners.push(runner);
    }
    const waiting = db.query('SELECT 1');
    await sleep(200);
    const seen = { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
    const { states } = await watch.one(`SELECT array_agg(DISTINCT state) AS states FROM pg_stat_activity WHERE application_name = 'app'`);
    for (const runner of runners) await runner.release();
    await waiting;
    return { ...seen, states };
  },
  async runnerCode() {
    const inRunner = book.runnerCode();
    const results = {};
    const attempt = async (label, work, target = db) => {
      await reset();
      const error = await failure(inRunner(target, work));
      results[label] = { error: error?.message ?? null, code: error?.code ?? null, ...(await state()), idle: pool.idleCount === pool.totalCount, session: (await settled()) && 'idle' };
    };
    const takeAnd = (last) => async (m) => { await m.decrement(Stock, { productId: 7 }, 'quantity', 1); await last(m); };
    await attempt('ok', takeAnd(async () => {}));
    await attempt('app', takeAnd(appError));
    await attempt('db', takeAnd(dbError));
    const broken = { createQueryRunner: () => Object.assign(db.createQueryRunner(), { startTransaction() { return this.query('SELECT 1/0'); } }) };
    await attempt('start', async () => {}, broken);
    return results;
  },
  async swallowed() {
    await reset();
    const error = await failure(db.transaction(async (m) => {
      await m.decrement(Stock, { productId: 7 }, 'quantity', 1);
      await m.insert(Order, BAD).catch(() => {});
    }));
    const raw = await session('raw');
    await raw.run('BEGIN'); await raw.run('SELECT 1/0');
    const { command } = await raw.client.query('COMMIT');
    await raw.end();
    return { error, command, ...(await state()), sent: lines() };
  },
  async originalError() {
    await reset();
    const result = await failure(db.transaction(async (m) => {
      await m.decrement(Stock, { productId: 7 }, 'quantity', 1);
      await watch.rows('SELECT pg_terminate_backend($1)', [await pidOf(m)]);
      await waitUntil(() => m.queryRunner.isReleased, '끊김을 앎');
      throw new Error('앱의 검사 실패');
    }));
    const dbFailure = await db.transaction((m) => m.insert(Order, BAD)).catch((e) => ({ type: e.constructor.name, code: e.code, constraint: e.driverError.constraint }));
    return { result, dbFailure, ...(await state()) };
  },
  // pool.query로 BEGIN을 보낸 뒤 다른 요청이 그 연결을 빌린다.
  async poolBegin() {
    await reset();
    const alone = [];
    for (let i = 0; i < 3; i += 1) alone.push((await pool.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
    await Promise.all([1, 2].map(() => pool.query('SELECT pg_sleep(0.05)')));
    await pool.query('BEGIN');
    const other = await pool.connect();
    const otherState = (await activity(other.processID)).state;
    await pool.query('UPDATE stock SET quantity = quantity - 1 WHERE product_id = 7');
    await pool.query('ROLLBACK');
    const after = await state();
    await other.query('ROLLBACK'); other.release();
    return { aloneSame: new Set(alone).size === 1, otherState, ...after };
  },
  async rollbackCheck() {
    const without = (part) => (source) => {
      if (!source.includes(part)) throw new Error(`시험에 없는 부분: ${part}`);
      return source.replace(part, '');
    };
    // 몇째 주문에서 실패했는지. 모두 통과하면 0.
    const attempt = async (orders, change) => {
      await reset();
      let placed = 0;
      const counted = { place: (...args) => { placed += 1; return orders.place(...args); } };
      const result = await failure(book.rollbackCheck({ assert, mock }, change)(db, counted, orders.stock, orders.coupons ?? { async check() {} }, BAD, orderOf(1), item));
      await settled();
      if (result && result.type !== 'AssertionError') throw new Error(result.message);
      return result ? placed : 0;
    };
    const often = async (orders) => {
      const results = [];
      for (let i = 0; i < 20; i += 1) results.push(await attempt(orders()));
      return [...new Set(results)];
    };
    // 앱에서 시간을 보내다가 주입받은 Repository로 늦게 고치는 코드. 콜백이 끝난 뒤에도 커밋된다.
    let lateWork;
    const lateTake = () => {
      const orders = parallel();
      orders.stock.take = () => { lateWork = sleep(200).then(() => db.getRepository(Stock).decrement({ productId: 7 }, 'quantity', 1)); return lateWork; };
      return orders;
    };
    const late = await attempt(lateTake());
    const lateUnsettled = await attempt(lateTake(), without('  await settle();\n'));
    await lateWork;
    // 쿠폰을 확인하기도 전에 엉뚱한 오류로 실패하는 코드. 남는 값은 없다.
    const brokenCoupon = () => {
      const orders = parallel({ sequential: true });
      const { check } = orders.coupons;
      orders.coupons.check = (m, code) => { if (code === 'USED') throw new Error('엉뚱한 실패'); return check(m, code); };
      return orders;
    };
    return {
      late, lateUnsettled,
      injected: await often(injected), parallel: await often(parallel), reversed: await often(() => parallel({ reversed: true })),
      fixed: await often(() => parallel({ sequential: true })),
      withoutCoupon: await attempt(parallel(), without("  [[order, item, 'USED'],\n    { message: '이미 쓴 쿠폰' }],\n")),
      otherError: await attempt(brokenCoupon()), otherErrorUnchecked: await attempt(brokenCoupon(), (source) => source.replace('...args), error', '...args)')),
      withoutLog: await attempt(parallel({ reversed: true }), without(',\n    (SELECT count(*) FROM stock_log) AS l')),
    };
  },
  async oneStatement() {
    await reset();
    const sql = book.codeOf('재고와 이력을 한 문장으로');
    const enough = await db.query(sql);
    const first = await state();
    await watch.rows('UPDATE stock SET quantity = 1 WHERE product_id = 7');
    const short = await db.query(sql);
    return { enough: enough.length, first, short: short.length, second: await state() };
  },
  async diagnosis() {
    await reset();
    const sql = book.codeOf('열어 둔 채 쉬는 트랜잭션 찾기');
    const find = async () => (await watch.rows(sql)).map(({ pid, state: s, last_query: query }) => ({ pid, state: s, query }));
    const quiet = await find();
    const aborted = await leave(dbError, { release: false });
    const open = await leave(appError, { release: false });
    const early = await find();
    await sleep(5200);
    const normal = db.createQueryRunner();
    await normal.startTransaction(); await normal.query('SELECT 1');
    const late = await find();
    const longQuery = pool.query('SELECT pg_sleep(5.5)');
    await normal.rollbackTransaction(); await normal.release();
    await closeLeft(aborted); await closeLeft(open);
    await sleep(5200);
    const whileActive = await find();
    await longQuery;
    return { quiet, early, late, whileActive, pids: { aborted: aborted.pid, open: open.pid } };
  },
};

const scene = scenes[process.argv[2]];
if (!scene) throw new Error(`없는 장면: ${process.argv[2]}`);
report(await scene());
process.exit(0);
