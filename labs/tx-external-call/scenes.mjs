// 장면 하나를 실행하고 결과를 JSON 한 줄로 적는다. 사용: node scenes.mjs <장면> [값…]
import { EntitySchema, openDataSource } from '../tx-common/orm.mjs';
import { outcome, pg, report, session, sleep, waitBlocked, waitUntil } from '../tx-common/session.mjs';
import { codeOf, problemCode, statements, stepQuery } from './book.mjs';
import { fill, oneByOne, openShop, SQL } from './shop.mjs';

const watch = await session('watch');
const POOL = 5;
const held = () => { let open; const gate = new Promise((resolve) => { open = resolve; }); return { gate, open }; };
const reset = async () => {
  await watch.rows('TRUNCATE orders, order_request, payment, job');
  await watch.rows('UPDATE stock SET quantity = 100');
};
const appCount = async (where) => (await watch.one(
  `SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = 'app' AND ${where}`)).n;
const facts = async (id) => ({
  ...(await watch.one(`SELECT (SELECT quantity FROM stock WHERE product_id = 7) AS stock, (SELECT state FROM payment WHERE order_id = $1) AS state,
    (SELECT status FROM orders WHERE id = $1) AS status, (SELECT count(*)::int FROM job WHERE order_id = $1) AS jobs`, [id])) });

class Order {}
const column = (name, type, more = {}) => ({ name, type, ...more });
const entities = [new EntitySchema({ name: 'Order', target: Order, tableName: 'orders', columns: {
  id: column('id', 'bigint', { primary: true }), customerId: column('customer_id', 'bigint'), createdAt: column('created_at', 'timestamptz'),
  updatedAt: column('updated_at', 'timestamptz'), sellerId: column('seller_id', 'int'), totalAmount: column('total_amount', 'int'),
  status: column('status', 'text'), orderNo: column('order_no', 'text') } })];
const orderOf = (id) => ({ id, customerId: 1, createdAt: new Date(), updatedAt: new Date(), sellerId: 1, totalAmount: 30000, status: 'pending', orderNo: `ORD-${id}` });
const rowsOf = (result) => (Array.isArray(result[0]) ? result[0] : result);

// 결제사가 답하지 않는 동안 주문 10건과 상품 조회 1건을 보낸다.
const crowd = async (method, sameProduct) => {
  await reset();
  const { db, pool } = await openDataSource({ entities, poolSize: POOL, applicationName: 'app' });
  const { gate, open } = held();
  let charging = 0;
  const payments = { charge: async () => { charging += 1; await gate; return '승인'; } };
  const stock = { take: (manager, item) => manager.query('UPDATE stock SET quantity = quantity - 1 WHERE product_id = $1 AND quantity >= 1', [item.productId]) };
  const transaction = (work) => db.transaction((manager) => work(async (sql) => rowsOf(await manager.query(sql))));
  const shop = openShop({ transaction, payments });
  const METHODS = {
    inside: (n, product) => problemCode()(db, stock, payments, orderOf(n), { productId: product }, Order),
    outside: (n, product) => shop.order({ id: n, key: `crowd-${n}`, product }),
  };
  const orders = Array.from({ length: 10 }, (_, i) => METHODS[method](i + 1, sameProduct ? 7 : i + 1));
  const full = { inside: sameProduct ? 1 : POOL, outside: 10 }[method];
  await waitUntil(() => charging === full, '결제사를 부른 주문');
  if (method === 'inside' && sameProduct) await waitUntil(async () => await appCount(`wait_event_type = 'Lock'`) === POOL - 1, '락 대기');
  let looked = false;
  const lookup = db.query('SELECT quantity FROM stock WHERE product_id = 20').then(() => { looked = true; });
  if (method === 'outside') await lookup;
  await sleep(100);
  const seen = { charging, locks: await appCount(`wait_event_type = 'Lock'`), waiting: pool.waitingCount, looked,
    idleInTransaction: await appCount(`state = 'idle in transaction'`), active: await appCount(`state = 'active' AND wait_event_type IS DISTINCT FROM 'Lock'`) };
  const longIdle = async () => (await watch.rows(stepQuery(1))).length;
  await sleep(1100);
  seen.diagnosed = await longIdle();
  open();
  await Promise.all([...orders, lookup]);
  seen.after = await longIdle();
  seen.saved = (await watch.one('SELECT count(*)::int AS n FROM orders')).n;
  await db.destroy();
  return seen;
};

// 커밋 전에 내보낸 작업과 캐시 지우기.
const early = async () => {
  await reset();
  const [server, worker] = [await session('server'), await session('worker')];
  const SAVE = SQL.SAVE_ORDER;
  const find = async (id) => (await worker.rows('SELECT id FROM orders WHERE id = $1', [id])).length;
  const place = async (id, end) => {
    const queue = [];
    await server.rows('BEGIN');
    await server.rows(fill(SAVE, { id }));
    queue.push(id);
    const before = await find(queue[0]);
    await server.rows(end);
    return { before, after: await find(id), sent: queue.length };
  };
  const cacheAfter = async (deleteBeforeCommit) => {
    await reset();
    const cache = new Map([['stock', 100]]);
    const read = async () => {
      if (!cache.has('stock')) cache.set('stock', (await worker.one('SELECT quantity FROM stock WHERE product_id = 7')).quantity);
      return cache.get('stock');
    };
    await server.rows('BEGIN');
    await server.rows('UPDATE stock SET quantity = 99 WHERE product_id = 7');
    if (deleteBeforeCommit) cache.delete('stock');
    await read();
    await server.rows('COMMIT');
    if (!deleteBeforeCommit) cache.delete('stock');
    return read();
  };
  return { commit: await place(1, 'COMMIT'), rollback: await place(2, 'ROLLBACK'), cacheBefore: await cacheAfter(true), cacheAfter: await cacheAfter(false) };
};

// 결제 시작과 만료를 같은 결제 행에서 겹친다. 먼저 바꾼 쪽은 끝내기 전에 상대가 락을 기다리는지 확인한다.
const race = async (first, end) => {
  await reset();
  const [a, b, server] = [await session('first'), await session('second'), await session('server')];
  const shop = openShop({ transaction: oneByOne(server), payments: {} });
  await shop.reserve({ id: 1, key: 'race' });
  await watch.rows(`UPDATE payment SET expires_at = now() - interval '1 s' WHERE order_id = 1`);
  const sql = { start: [SQL.START], expire: [SQL.EXPIRE, SQL.RETURN_STOCK, SQL.CANCEL] };
  const second = { start: 'expire', expire: 'start' }[first];
  const rest = async (conn, side, changed) => { if (changed) for (const next of sql[side].slice(1)) await conn.rows(fill(next, { id: 1 })); };
  for (const conn of [a, b]) await conn.rows('BEGIN');
  const one = (await a.rows(fill(sql[first][0], { id: 1 }))).length;
  await rest(a, first, one);
  const waiting = b.rows(fill(sql[second][0], { id: 1 }));
  await waitBlocked(watch, b.pid);
  await a.rows(end);
  const two = (await waiting).length;
  await rest(b, second, two);
  await b.rows('COMMIT');
  return { first: one, second: two, ...(await facts(1)) };
};

const provider = () => session('결제사', { database: 'provider' });
const chargesOf = async (conn, id) => (await conn.one('SELECT count(*)::int AS n FROM charge WHERE order_id = $1', [id])).n;

// 같은 키를 다시 보낸다. again은 끝나지 않은 주문을 찾으면 결제를 다시 부르는 코드다.
const resend = async (mode, id, key) => {
  const [conn, paid] = [await session('second'), await provider()];
  const charge = (order) => paid.rows('INSERT INTO charge VALUES ($1)', [order]).then(() => '승인');
  const shop = openShop({ transaction: oneByOne(conn), payments: { charge } });
  const before = await shop.stateOf(id);
  const again = async () => {
    const found = await shop.reserve({ id: id + 5000, key });
    if (['pending', 'requesting'].includes(await shop.stateOf(found.id))) await charge(found.id);
  };
  const answer = mode === 'again' ? await again() : await shop.order({ id: id + 5000, key });
  return { before, answer: answer ?? null, charges: await chargesOf(paid, id), ...(await facts(id)) };
};

const waitingOrder = async (mode, id, key) => {
  const [conn, paid] = [await session('first'), await provider()];
  const { gate, open } = held();
  let called = false;
  const payments = { charge: async (order) => { await paid.rows('INSERT INTO charge VALUES ($1)', [order]); called = true; await gate; return '승인'; } };
  const first = openShop({ transaction: oneByOne(conn), payments }).order({ id, key });
  await waitUntil(() => called, '첫 요청의 결제');
  const seen = await resend(mode, id, key);
  open();
  return { ...seen, first: await first, last: await resend('state', id, key) };
};

const later = async (id, key) => {
  const conn = await session('expirer');
  const shop = openShop({ transaction: oneByOne(conn), payments: {} });
  const early = await shop.expire(id);
  await watch.rows(`UPDATE payment SET expires_at = now() - interval '1 s' WHERE order_id = $1`, [id]);
  const stock = (await facts(id)).stock;
  const expired = await shop.expire(id);
  const seen = await resend('state', id, key);
  return { early, expired, returned: seen.stock - stock, answer: seen.answer, state: seen.state, status: seen.status };
};

const results = async () => {
  await reset();
  const conn = await session('server');
  const run = async (id, charge) => {
    let calls = 0;
    const logged = [];
    const payments = { charge: (order) => { calls += 1; return charge(order); } };
    const shop = openShop({ transaction: oneByOne(conn), payments, log: { error: (line) => logged.push(line) } });
    const said = await outcomeOf(shop.order({ id, key: `result-${id}` }));
    const again = await shop.order({ id: id + 1, key: `result-${id}` });
    return { said, again, calls, logged, ...(await facts(id)) };
  };
  const outcomeOf = (promise) => promise.catch((error) => error.message);
  const paid = await run(1, async () => '승인');
  const refused = await run(11, async () => '거절');
  const unknown = await run(21, async () => { throw Object.assign(new Error('시간 초과'), { code: 'ETIMEDOUT' }); });
  await watch.rows('UPDATE stock SET quantity = 0 WHERE product_id = 7');
  const soldOut = await outcomeOf(openShop({ transaction: oneByOne(conn), payments: {} }).order({ id: 31, key: 'sold-out' }));
  const keys = (await watch.one(`SELECT count(*)::int AS n FROM order_request WHERE idem_key = 'sold-out'`)).n;
  return { paid, refused, unknown, soldOut, keys };
};

// 첫 요청이 승인을 기다리는 사이에 다른 쪽이 그 주문을 먼저 끝낸다. 그 뒤 승인이 도착한다.
const lateApproval = async (ending) => {
  await reset();
  const [conn, other] = [await session('server'), await session('직원')];
  const { gate, open } = held();
  let called = false;
  const payments = { charge: async () => { called = true; await gate; return '승인'; } };
  const first = openShop({ transaction: oneByOne(conn), payments }).order({ id: 1, key: 'late-approval' });
  await waitUntil(() => called, '첫 요청의 결제');
  const staff = openShop({ transaction: oneByOne(other), payments: {} });
  await (ending === '정리' ? staff.settle(1) : staff.finish(1, ending));
  const early = await staff.order({ id: 3, key: 'late-approval' });
  open();
  const said = await first;
  const kinds = (await watch.rows('SELECT kind FROM job WHERE order_id = 1 ORDER BY kind')).map((row) => row.kind);
  const { stock, state, status } = await facts(1);
  // 결제사가 취소를 끝낸 뒤라고 친다. 취소 요청 자체는 이 장면에서 보지 않는다.
  await watch.rows(`UPDATE job SET status = 'done' WHERE kind = 'payment-check'`);
  const settled = await openShop({ transaction: oneByOne(other), payments: {} }).order({ id: 2, key: 'late-approval' });
  return { early, said, settled, stock, state, status, kinds };
};

// 승인이 먼저 확정된 주문을 직원이 뒤늦게 실패로 정리하려 한다.
const settleLate = async () => {
  await reset();
  const shop = openShop({ transaction: oneByOne(await session('server')), payments: { charge: async () => '승인' } });
  const said = await shop.order({ id: 1, key: 'settle-late' });
  return { said, settled: await shop.settle(1), ...(await facts(1)) };
};

// 결제를 시작하기 전에 죽은 주문에 같은 키가 한꺼번에 다시 온다.
const resendTogether = async (id, key, n) => {
  const paid = await provider();
  const charge = (order) => paid.rows('INSERT INTO charge VALUES ($1)', [order]).then(() => '승인');
  const conns = await Promise.all(Array.from({ length: n }, (_, i) => session(`다시 보냄 ${i}`)));
  const said = await Promise.all(conns.map((conn, i) => openShop({ transaction: oneByOne(conn), payments: { charge } }).order({ id: id + 5000 + i, key })));
  return { said, charges: await chargesOf(paid, id), ...(await facts(id)) };
};

// 요청이 아직 가는 중이라 결제사가 "그런 결제가 없다"고 답한다. refuse는 이 답을 거절로 다루고, wait는 나중에 다시 묻는다.
const noRecord = async (mode) => {
  await reset();
  await watch.rows('UPDATE stock SET quantity = 1 WHERE product_id = 7');
  const [conn, paid] = [await session('server'), await provider()];
  await paid.rows('TRUNCATE charge');
  const { gate, open } = held();
  const sent = [];
  const lost = async (id) => {
    sent.push(gate.then(() => paid.rows('INSERT INTO charge VALUES ($1)', [id])));
    throw Object.assign(new Error('시간 초과'), { code: 'ETIMEDOUT' });
  };
  const slow = openShop({ transaction: oneByOne(conn), payments: { charge: lost } });
  await slow.order({ id: 1, key: 'slow' });
  const ask = async () => ((await chargesOf(paid, 1)) ? '승인' : '없음');
  const first = await ask();
  if (mode === 'refuse') await slow.finish(1, '거절');
  const other = openShop({ transaction: oneByOne(conn), payments: { charge: (id) => paid.rows('INSERT INTO charge VALUES ($1)', [id]).then(() => '승인') } });
  const second = await other.order({ id: 2, key: 'other' }).catch((error) => error.message);
  open();
  await Promise.all(sent);
  const again = await ask();
  await slow.finish(1, again);
  return { first, second, again, charges: await chargesOf(paid, 1), ...(await facts(1)) };
};

// 예약은 상품 7, 8의 순서로 한다. 예약을 푸는 작업이 적은 순서대로 되돌린다.
const releaseOrder = async (...products) => {
  await reset();
  const [expirer, buyer] = [await session('expirer'), await session('buyer')];
  const TAKE = SQL.TAKE_STOCK;
  const touch = async (conn, sql, items) => {
    const result = await conn.run(fill(sql, { id: 1, product: items[0] }));
    return !result.ok || items.length === 1 ? result : touch(conn, sql, items.slice(1));
  };
  const end = async (conn, result) => { await conn.rows(result.ok ? 'COMMIT' : 'ROLLBACK'); return result.code ?? '끝남'; };
  await expirer.rows('BEGIN');
  await buyer.rows('BEGIN');
  await touch(expirer, SQL.RETURN_STOCK, products.slice(0, 1));
  const buying = touch(buyer, TAKE, [7, 8]).then((result) => end(buyer, result));
  await waitBlocked(watch, buyer.pid);
  const releasing = touch(expirer, SQL.RETURN_STOCK, products.slice(1)).then((result) => end(expirer, result));
  return (await Promise.all([buying, releasing])).toSorted();
};

// 결제 대기를 찾은 둘이 함께 이어서 하면, 시작 표시에 성공한 하나만 부른다.
const continued = async () => {
  await reset();
  const [a, b] = [await session('a'), await session('b')];
  const shops = [a, b].map((conn) => openShop({ transaction: oneByOne(conn), payments: {} }));
  await shops[0].reserve({ id: 1, key: 'continued' });
  return (await Promise.all(shops.map((shop) => shop.start(1)))).filter(Boolean).length;
};

const inTransaction = async (config, work) => {
  const conn = await session('limited', config);
  await conn.rows('BEGIN');
  const first = await work(conn);
  return { first: first.code ?? null, next: (await conn.run('SELECT 1')).code ?? null, alive: (await watch.one('SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1', [conn.pid])).n };
};
const limits = async () => {
  const names = ['lock_timeout', 'statement_timeout', 'idle_in_transaction_session_timeout', 'transaction_timeout'];
  const defaults = {};
  for (const name of names) defaults[name] = Object.values(await watch.one(`SHOW ${name}`))[0];
  await reset();
  const holder = await session('holder');
  await holder.rows('BEGIN');
  await holder.rows('UPDATE stock SET quantity = 1 WHERE product_id = 7');
  const lock = await inTransaction({ lock_timeout: 200 }, (c) => c.run('UPDATE stock SET quantity = 2 WHERE product_id = 7'));
  await holder.rows('ROLLBACK');
  const statement = await inTransaction({ statement_timeout: 200 }, (c) => c.run('SELECT pg_sleep(5)'));
  // 쉬는 동안 끊기면 오류 코드는 연결의 error 이벤트로 온다.
  const idle = async (sql, config) => {
    const conn = await session('idle', config);
    let code = null;
    conn.client.once('error', (error) => { code = error.code ?? null; });
    await conn.rows('BEGIN');
    if (sql) await conn.rows(sql);
    await sleep(800);
    const { n } = await watch.one('SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1', [conn.pid]);
    return { code, alive: n };
  };
  const setLocal = (name, value) => `SET LOCAL ${name} = '${value}'`;
  const query = new pg.Client({ query_timeout: 200 });
  query.on('error', () => {});
  await query.connect();
  const pid = query.processID;
  const forgot = await query.query('SELECT pg_sleep(2)').then(() => null, (error) => error.message);
  const still = (await watch.one('SELECT state FROM pg_stat_activity WHERE pid = $1', [pid]))?.state;
  const pool = new pg.Pool({ max: 1, connectionTimeoutMillis: 200 });
  await pool.connect();
  const noConnection = await pool.connect().then(() => null, (error) => error.message);
  return {
    defaults, lock, statement,
    idle: await idle(null, { idle_in_transaction_session_timeout: 200 }),
    transaction: await idle(setLocal('transaction_timeout', '200ms')),
    shorterWins: await idle(setLocal('transaction_timeout', '200ms'), { idle_in_transaction_session_timeout: 400 }),
    // 이 장의 사고처럼 트랜잭션을 열고 쉴 때는 두 제한이 끊지 않는다.
    notThese: await idle(null, { lock_timeout: 200, statement_timeout: 200 }),
    query: { forgot, still }, pool: noConnection,
  };
};

// 원고의 역할 설정을 걸고, 결제를 안에 둔 채 연결이 끊기게 한다.
const cutWhilePaying = async () => {
  await reset();
  await watch.rows('CREATE ROLE shop_app LOGIN');
  for (const sql of statements('앱의 역할에 시간 제한 두기')) await watch.rows(sql);
  const role = await session('role', { user: 'shop_app' });
  const shown = await role.one(`SELECT current_setting('statement_timeout') AS s, current_setting('idle_in_transaction_session_timeout') AS i, current_setting('transaction_timeout') AS t`);
  const { db, pool } = await openDataSource({ entities, poolSize: 2, applicationName: 'app', extra: { idle_in_transaction_session_timeout: 300 } });
  let charged = 0;
  const payments = { charge: async () => { charged += 1; await sleep(900); } };
  const stock = { take: (manager) => manager.query('UPDATE stock SET quantity = quantity - 1 WHERE product_id = 7') };
  const failed = await problemCode()(db, stock, payments, orderOf(1), {}, Order).then(() => null, (error) => error.constructor.name);
  const lookup = (await db.query('SELECT 1 AS ok'))[0].ok;
  const total = pool.totalCount;
  await db.destroy();
  return { shown, charged, failed, lookup, total, ...(await facts(1)) };
};

// pg의 풀에서 빌린 연결이 끊긴다. listen이 없으면 프로세스가 끝나야 한다.
const deadClient = async (listen) => {
  const pool = new pg.Pool({ max: 1, idle_in_transaction_session_timeout: 200 });
  pool.on('error', () => {});
  const client = await pool.connect();
  if (listen) client.on('error', () => {});
  const old = client.processID;
  await client.query('BEGIN');
  await sleep(800);
  const inPool = pool.totalCount;
  client.release();
  const next = await pool.connect();
  return { inPool, replaced: next.processID !== old, open: (await next.query('SELECT 1')).rowCount };
};
const deadIdle = async () => {
  const pool = new pg.Pool({ max: 1 });
  pool.on('error', () => {});
  const client = await pool.connect();
  const pid = client.processID;
  client.release();
  await watch.rows('SELECT pg_terminate_backend($1)', [pid]);
  return waitUntil(() => pool.totalCount === 0, '풀에서 빠짐');
};

const stuck = async () => {
  await reset();
  const [FIND_STUCK] = statements('멈춘 결제 찾기');
  const conn = await session('server');
  const shop = openShop({ transaction: oneByOne(conn), payments: {} });
  for (const id of [1, 2, 3, 4]) await shop.reserve({ id, key: `stuck-${id}` });
  await shop.start(2);
  await shop.start(3);
  await shop.finish(3, '승인');
  const normal = await watch.rows(FIND_STUCK);
  await watch.rows(`UPDATE payment SET expires_at = expires_at - interval '1 hour', changed_at = changed_at - interval '1 hour' WHERE order_id < 4`);
  return { normal, stuck: (await watch.rows(FIND_STUCK)).map((r) => [r.state, Number(r.payments)]) };
};

const [name, ...args] = process.argv.slice(2);
const parsed = args.map((value) => (/^\d+$/.test(value) ? Number(value) : value));
const SCENES = { settleLate,
  crowd: (method, same) => crowd(method, same === 'same'), early, race, resend, waitingOrder, later, results, lateApproval, resendTogether, noRecord, releaseOrder, continued, limits, cutWhilePaying,
  deadClient: (listen) => deadClient(listen === 'listen'), deadIdle, stuck,
};
report(await SCENES[name](...parsed));
process.exit(0);
