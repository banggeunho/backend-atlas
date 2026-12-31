// node scenes.mjs <장면>. 마지막 줄에 결과를 JSON으로 적는다. 순서는 상태를 확인하며 정하므로 다시 실행해도 같다.
import { report, session, sleep, waitUntil } from '../tx-common/session.mjs';
import { codeOf, HEADS, LINE, poolCode, SESSIONS, UNNAMED } from './book.mjs';
import { openShop } from './shop.mjs';

const POOL = 5;
const REPORT = "SELECT count(*) FROM orders WHERE status = 'paid'";
const ALTER = 'ALTER TABLE orders ADD COLUMN gift_message text';
const watch = await session('watch');
const readPool = poolCode();
const gate = () => { let open; const opened = new Promise((resolve) => { open = resolve; }); return { opened, open }; };
const requestOf = (name) => name?.match(/ (r\d+)$/)?.[1];

// 원고의 코드와 SQL로 앱과 DB를 같은 때에 본다.
const snapshot = async (shop) => {
  const pool = await readPool(shop.db);
  const sessions = await watch.rows(codeOf(shop.bare ? UNNAMED : SESSIONS));
  const heads = await watch.rows(codeOf(HEADS));
  const stage = (name) => shop.last.get(requestOf(name)) ?? null;
  // 그 트랜잭션을 연 때를 품은, 이미 응답한 주문 요청의 수
  const ended = ({ xact_start: at }) => shop.access.filter((a) => a.path === '/orders' && a.from <= at && at <= a.to).length;
  return {
    pool,
    sessions: sessions.map((s) => ({ ...s, stage: stage(s.request), ended: ended(s) })),
    heads: heads.map((h) => ({ ...h, blocked: Number(h.blocked), stage: stage(h.name), ended: ended(h) })),
    locks: sessions.filter((s) => s.waits_on === 'Lock').length,
  };
};
const full = (shop, { waiting = POOL, locks = 0 } = {}) => waitUntil(async () => {
  const now = await snapshot(shop);
  return now.pool.waiting === waiting && now.pool.borrowed === POOL && now.locks === locks && now;
}, `풀 대기 ${waiting}, 락 대기 ${locks}`);
// 두 번 본다. between이 없으면 그대로인지 0.5초 뒤에 본다.
const twice = async (shop, want, between = () => sleep(500)) => {
  const first = await full(shop, want);
  await between();
  return [first, await snapshot(shop)];
};
const times = (n, work) => Array.from({ length: n }, (_, i) => work(i + 1));
const stock = async (id = 1) => (await watch.one('SELECT quantity FROM stock WHERE product_id = $1', [id])).quantity;
const terminate = (pid) => watch.one('SELECT pg_terminate_backend($1, 5000) AS sent', [pid]);
const cancel = (pid) => watch.one('SELECT pg_cancel_backend($1) AS sent', [pid]);
// 남은 세션을 끊어 모두 끝나게 한다.
const clear = async (jobs) => {
  await watch.rows("SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE usename = 'shop_app' AND state LIKE 'idle in transaction%'");
  await Promise.all(jobs);
};

// 평소의 주문 몇 건이 먼저 지나간 서버
const warm = async (options) => {
  const shop = await openShop(options);
  for (let n = 11; n <= 13; n += 1) { await shop.orders.plain(n); await sleep(5); }
  return shop;
};
const nested = async ({ sameProduct = false, ...options } = {}) => {
  const shop = await warm(options);
  const jobs = times(POOL, (n) => shop.orders.nested(sameProduct ? 1 : n));
  const seen = await twice(shop, sameProduct ? { waiting: 1, locks: POOL - 1 } : { waiting: POOL });
  return { shop, jobs, seen };
};
const external = async ({ sameProduct = false, ...options } = {}) => {
  const shop = await warm(options);
  const pay = gate();
  const jobs = times(POOL * 2, (n) => shop.orders.payInside(sameProduct ? 1 : n, () => pay.opened));
  const seen = await twice(shop, { waiting: POOL, locks: sameProduct ? POOL - 1 : 0 });
  return { shop, jobs, seen, pay };
};
// 실패한 요청이 연결을 쥔 채 끝난 뒤 새 주문이 온다.
const leaked = async (failed, { sameProduct = false, rollback = false, ...options } = {}) => {
  const shop = await warm(options);
  for (let n = 1; n <= failed; n += 1) { await shop.orders.leak(n, { rollback }); await sleep(5); }
  const locks = sameProduct ? POOL - failed : 0;
  const jobs = times(POOL + (POOL - failed), (n) => shop.orders.plain(sameProduct ? 1 : n + failed));
  const seen = await twice(shop, { waiting: POOL, locks });
  return { shop, jobs, seen };
};

// 락을 쥔 주문이 앱에서 일하는 동안 나머지가 기다린다. 두 번 보는 사이에 하나를 보낸다.
const hotRow = async (options) => {
  const shop = await warm(options);
  const gates = [];
  const work = () => { const g = gate(); gates.push(g); return g.opened; };
  const jobs = times(POOL * 2, () => shop.orders.plain(1, work));
  const next = async () => {
    gates[0].open();
    await waitUntil(() => gates.length === 2, '다음 주문이 락을 얻음');
    await full(shop, { waiting: POOL - 1, locks: POOL - 1 });
  };
  const seen = await twice(shop, { waiting: POOL, locks: POOL - 1 }, next);
  return { shop, jobs, gates, seen };
};
const tableQueue = async (options) => {
  const shop = await warm(options);
  const [analyst, deploy] = [await session('analyst'), await session('deploy')];
  await analyst.rows('BEGIN');
  await analyst.rows(REPORT);
  const altering = deploy.run(ALTER);
  await waitUntil(async () => (await watch.rows(codeOf(HEADS))).length === 1, 'ALTER의 대기');
  const jobs = times(POOL * 2, shop.orders.read);
  const seen = await twice(shop, { waiting: POOL, locks: POOL });
  return { shop, jobs, seen, analyst, deploy, altering };
};
const BARE = { bare: true };
const unprepared = {
  nested: () => nested(BARE), external: () => external(BARE), leakedFull: () => leaked(POOL, BARE), notReleased: () => leaked(POOL, { ...BARE, rollback: true }),
  leakedLock: () => leaked(1, { ...BARE, sameProduct: true }), externalSameProduct: () => external({ ...BARE, sameProduct: true }), hotRow: () => hotRow(BARE), tableQueue: () => tableQueue(BARE),
};

const scenes = {
  async nested() {
    const { shop, jobs, seen } = await nested();
    const [{ pid }] = await watch.rows("SELECT pid FROM pg_stat_activity WHERE application_name LIKE 'order-1 %' LIMIT 1");
    const { sent } = await terminate(pid);
    await Promise.all(jobs);
    return { seen, terminated: sent, errors: shop.errors, after: await snapshot(shop) };
  },
  // 같은 상품이면 첫 주문은 풀을, 나머지는 첫 주문의 락을 기다린다.
  async nestedSameProduct() {
    const { shop, jobs, seen } = await nested({ sameProduct: true });
    await terminate(seen[0].heads[0].pid);
    await Promise.all(jobs);
    return { seen, errors: shop.errors, after: await snapshot(shop) };
  },
  // SQL 오류 뒤 롤백하지 않은 요청 다섯. 락은 풀렸는지 같은 상품을 다른 세션으로 고쳐 본다.
  async aborted() {
    const shop = await warm();
    for (let n = 1; n <= POOL; n += 1) await shop.orders.leakAborted(n);
    times(POOL, (n) => shop.orders.plain(n));
    const seen = await twice(shop, { waiting: POOL });
    await watch.rows("SET lock_timeout = '500ms'");
    const { ok } = await watch.run('UPDATE stock SET quantity = quantity WHERE product_id = 1');
    return { seen, unlocked: ok, held: (await watch.rows("SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.usename = 'shop_app'")).length };
  },
  // 정상인데 바쁜 서버. 저마다 앱에서 일하는 짧은 틈에 처음 보고, 끝낸 뒤 다음 주문들이 같은 틈에 있을 때 다시 본다.
  async busy(bare) {
    const shop = await warm({ bare: bare === 'bare' });
    const [first, second] = [gate(), gate()];
    let turn = 0;
    const work = () => { turn += 1; return turn <= POOL ? first.opened : second.opened; };
    const jobs = times(POOL * 3, (n) => shop.orders.plain(n, work));
    await full(shop, { waiting: POOL * 2 });
    await waitUntil(() => turn === POOL, '다섯 주문이 앱에서 일함');
    const next = async () => { first.open(); await waitUntil(() => turn === POOL * 2, '다음 다섯'); };
    const seen = await twice(shop, { waiting: POOL * 2 }, next);
    second.open();
    await Promise.all(jobs);
    return { seen, errors: shop.errors };
  },
  // 결제사가 처리하는 사이에 맨 앞을 끊는다. 결제는 그대로 승인된다.
  async payThenKill() {
    const shop = await warm();
    const before = await stock();
    const approved = [];
    const pay = gate();
    const job = shop.orders.payInside(1, async () => { await pay.opened; approved.push('승인'); });
    await waitUntil(() => shop.last.get('r4') === '결제사 호출', '결제 호출');
    const { pid } = await watch.one("SELECT pid FROM pg_stat_activity WHERE application_name = 'order-1 r4'");
    await terminate(pid);
    const atKill = shop.last.get('r4');
    pay.open();
    await job;
    return { atKill, approved: approved.length, restored: before - await stock(), errors: shop.errors };
  },
  async external() {
    const { shop, jobs, seen, pay } = await external();
    pay.open();
    await Promise.all(jobs);
    return { seen, errors: shop.errors, after: await snapshot(shop) };
  },
  async externalSameProduct() {
    const { shop, jobs, seen, pay } = await external({ sameProduct: true });
    pay.open();
    await Promise.all(jobs);
    return { seen, errors: shop.errors, after: await snapshot(shop) };
  },
  async leakedFull() {
    const { shop, jobs, seen } = await leaked(POOL);
    await clear(jobs);
    return { seen, errors: shop.errors, after: await snapshot(shop) };
  },
  async notReleased() {
    const { shop, seen } = await leaked(POOL, { rollback: true });
    return { seen };
  },
  // 한 요청이 닫지 않은 트랜잭션이 재고 1번의 락을 쥔다. 무엇을 끝내면 풀리는지도 차례로 본다.
  async leakedLock() {
    const before = await stock();
    const { shop, jobs, seen } = await leaked(1, { sameProduct: true });
    const head = seen[0].heads[0];
    const canceled = await cancel(head.pid);
    await sleep(300);
    const afterCancel = await snapshot(shop);
    const oldest = await watch.one("SELECT pid FROM pg_stat_activity WHERE wait_event_type = 'Lock' ORDER BY query_start LIMIT 1");
    const errorsBefore = shop.errors.length;
    await cancel(oldest.pid);
    await waitUntil(() => shop.errors.length > errorsBefore, '취소된 주문');
    const afterVictim = await full(shop, { waiting: POOL - 1, locks: POOL - 1 });
    const victimError = shop.errors.at(-1);
    const terminated = await terminate(head.pid);
    await Promise.all(jobs);
    return { seen, canceled, afterCancel, victimError, afterVictim, terminated, errors: shop.errors, after: await snapshot(shop), sold: before - await stock() };
  },
  async hotRow() {
    const { shop, jobs, gates, seen } = await hotRow();
    for (let i = 1; i < jobs.length; i += 1) { await waitUntil(() => gates.length > i, `${i}번째 주문`); gates[i].open(); }
    await Promise.all(jobs);
    return { seen, errors: shop.errors, after: await snapshot(shop) };
  },
  // 통계 조회(쉼) ← ALTER(기다림) ← 주문 조회. 막은 세션이 또 기다린다.
  async tableQueue() {
    const { shop, jobs, seen, analyst, deploy, altering } = await tableQueue();
    const line = await watch.rows(codeOf(LINE));
    const own = await session('own', { user: 'shop_app' });
    const ownView = { heads: await own.rows(codeOf(HEADS)), sessions: (await own.rows(codeOf(UNNAMED))).filter((x) => x.name === 'order-1') };
    const direct = await watch.rows("SELECT DISTINCT pg_blocking_pids(pid) AS pids FROM pg_stat_activity WHERE application_name = 'order-1' AND wait_event_type = 'Lock'");
    const noRight = await session('viewer', { user: 'viewer' });
    const hidden = (await noRight.rows(codeOf(HEADS))).length;
    await cancel(deploy.pid);
    const { code } = await altering;
    await Promise.all(jobs);
    const after = await snapshot(shop);
    await analyst.rows('COMMIT');
    return { seen, line, ownView, direct, pids: { analyst: analyst.pid, deploy: deploy.pid }, hidden, alter: code, errors: shop.errors, after };
  },
  // 이름도 요청 번호도 없는 서버에서 같은 멈춤을 본다.
  async unprepared(cause) {
    const { shop, seen } = await unprepared[cause]();
    const byName = (await watch.rows("SELECT pid FROM pg_stat_activity WHERE application_name LIKE 'order-1%'")).length;
    const names = [...new Set(seen[0].sessions.map((x) => x.name))];
    return { seen, byName, names, addresses: [...new Set(seen[0].sessions.map((x) => x.client_addr))], answered: shop.access.length };
  },
  // 결제를 기다리는 주문과 겹쳐, 다른 요청이 먼저 끝난다. 주소까지 맞춰야 갈린다.
  async overlapped() {
    const shop = await warm(BARE);
    const [pay, view] = [gate(), gate()];
    const browsing = shop.orders.browse(() => view.opened);
    const others = shop.orders.payOutside(12, () => view.opened);
    await waitUntil(() => shop.last.get('r5') === '결제사 호출', '먼저 커밋한 주문');
    times(POOL, (n) => shop.orders.payInside(n, () => pay.opened));
    await full(shop, { waiting: 0 });
    view.open();
    await Promise.all([browsing, others]);
    const { sessions } = await snapshot(shop);
    const at = sessions[0].xact_start;
    const covering = shop.access.filter((a) => a.from <= at && at <= a.to).map((a) => a.path).sort();
    return { covering };
  },
  // 한 트랜잭션에서 두 번 보면 처음 본 세션 정보가 그대로 남는다.
  async frozenView() {
    const [viewer, other] = [await session('viewer-1'), await session('other')];
    const look = async () => (await viewer.one("SELECT state FROM pg_stat_activity WHERE application_name = 'other'")).state;
    const views = async (begin, end) => {
      await viewer.rows(begin);
      await other.rows('BEGIN');
      const first = await look();
      await other.rows('COMMIT');
      const later = await look();
      await viewer.rows(end);
      return [first, later];
    };
    return { inside: await views('BEGIN', 'COMMIT'), apart: await views('SELECT 1', 'SELECT 1') };
  },
  // SET LOCAL로도 이름이 붙고 커밋하면 돌아간다.
  async localName() {
    const one = await session('order-1');
    const name = async () => (await one.one('SHOW application_name')).application_name;
    await one.rows('BEGIN');
    await one.rows("SET LOCAL application_name = 'order-1 r7'");
    const inside = await name();
    await one.rows('COMMIT');
    return { inside, after: await name() };
  },
  // 맨 앞이 일하는 중이면 취소로 풀린다. 롤백은 앱이 보내야 끝난다.
  async busyHead() {
    const shop = await openShop();
    const batch = await session('batch');
    const before = await stock();
    await batch.rows('BEGIN');
    await batch.rows('UPDATE stock SET quantity = quantity + 1');
    const working = batch.run('SELECT pg_sleep(60)');
    const jobs = times(POOL * 2, () => shop.orders.plain(1));
    const seen = await twice(shop, { waiting: POOL, locks: POOL });
    await cancel(batch.pid);
    const { code } = await working;
    await Promise.all(jobs);
    const state = (await watch.one('SELECT state FROM pg_stat_activity WHERE pid = $1', [batch.pid])).state;
    await batch.rows('ROLLBACK');
    return { seen, code, state, errors: shop.errors, after: await snapshot(shop), sold: before - await stock() };
  },
  // 고친 코드로 같은 요청을 보내고, 일하는 도중과 끝난 뒤를 본다.
  async fixed() {
    const shop = await openShop();
    const seen = {};
    await Promise.all(times(POOL, shop.orders.nestedFixed));
    seen.nested = await snapshot(shop);
    const pay = gate();
    const paying = times(POOL * 2, (n) => shop.orders.payOutside(n, () => pay.opened));
    await waitUntil(() => [...shop.last.values()].filter((s) => s === '결제사 호출').length === POOL * 2, '모두 결제 중');
    seen.external = await snapshot(shop);
    pay.open();
    await Promise.all(paying);
    await Promise.all(times(POOL, shop.orders.closed));
    seen.leaked = await snapshot(shop);
    const work = gate();
    const others = times(POOL, (n) => shop.orders.plain(n, () => work.opened));
    seen.hotRow = await full(shop, { waiting: 0 });
    work.open();
    await Promise.all(others);
    const analyst = await session('analyst');
    await analyst.rows(REPORT);
    await watch.rows(ALTER);
    await watch.rows('ALTER TABLE orders DROP COLUMN gift_message');
    await Promise.all(times(POOL * 2, shop.orders.read));
    seen.tableQueue = await snapshot(shop);
    return { seen, errors: shop.errors };
  },
  // 세션이 끊겨도 남는 트랜잭션이 맨 앞이면 pid는 0이다.
  async prepared() {
    const [owner, waiter] = [await session('owner'), await session('waiter')];
    await owner.rows('BEGIN');
    await owner.rows('UPDATE stock SET quantity = quantity WHERE product_id = 3');
    await owner.rows("PREPARE TRANSACTION 'transfer-1'");
    await owner.end();
    const waiting = waiter.run('UPDATE stock SET quantity = quantity WHERE product_id = 3');
    const [head] = await waitUntil(async () => { const rows = await watch.rows(codeOf(HEADS)); return rows.length && rows; }, '맨 앞');
    const found = (await watch.rows('SELECT gid FROM pg_prepared_xacts')).map((r) => r.gid);
    await watch.rows("ROLLBACK PREPARED 'transfer-1'");
    return { head, found, waited: (await waiting).ok, after: (await watch.rows(codeOf(HEADS))).length };
  },
  // 1초(deadlock_timeout)를 기준으로 네 가지 기다림을 만들고 통계를 견준다.
  async lockStats() {
    const [holder, waiter] = [await session('holder'), await session('waiter')];
    const read = async () => {
      await sleep(1200);
      return Number((await watch.one("SELECT coalesce(sum(waits), 0) AS n FROM pg_stat_lock WHERE locktype = 'transactionid'")).n);
    };
    const wait = async (holdFor, limit = '0') => {
      const from = await read();
      await holder.rows('BEGIN');
      await holder.rows('UPDATE stock SET quantity = quantity WHERE product_id = 2');
      await waiter.rows(`SET lock_timeout = '${limit}'`);
      const waiting = waiter.run('UPDATE stock SET quantity = quantity WHERE product_id = 2');
      await sleep(holdFor);
      const during = await read();
      await holder.rows('COMMIT');
      const { ok, code } = await waiting;
      return { code: ok ? null : code, during: during - from, after: (await read()) - from };
    };
    const short = await (async () => {
      const from = await read();
      await holder.rows('BEGIN');
      await holder.rows('UPDATE stock SET quantity = quantity WHERE product_id = 2');
      await waiter.rows("SET lock_timeout = '0'");
      const waiting = waiter.run('UPDATE stock SET quantity = quantity WHERE product_id = 2');
      await sleep(300);
      await holder.rows('COMMIT');
      const { ok, code } = await waiting;
      return { code: ok ? null : code, after: (await read()) - from };
    })();
    return { short, long: await wait(1500), timedOut: await wait(1800, '1500ms'), logs: (await watch.one('SHOW log_lock_waits')).log_lock_waits };
  },
};

report(await scenes[process.argv[2]](...process.argv.slice(3)));
process.exit(0);
