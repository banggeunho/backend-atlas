// 원고의 runAgain로 겹친 주문을 다시 실행하고, 감싸는 자리를 바꿔 견준다.
import { EntitySchema, openDataSource } from '../tx-common/orm.mjs';
import { outcome, report, session, waitBlocked, waitUntil } from '../tx-common/session.mjs';
import { NEAR, OLD_ROWS } from './buyers.mjs';
import { bookPurchase, bookRunner, codeOf } from './book.mjs';

const Note = new EntitySchema({ name: 'Note', tableName: 'note', columns: { id: { type: Number, primary: true }, title: { type: String }, price: { type: Number } } });
const { db, sent } = await openDataSource({ entities: [Note], poolSize: 4 });
const watch = await session('watch');
const other = await session('other');
const runAgain = bookRunner();

const [, COUNT_BOOK] = codeOf('격리 수준만').split(';');
const COUNT = COUNT_BOOK.replace('5001', '$1');
const countBought = async (m, customer) => Number(Object.values((await m.query(COUNT, [customer]))[0])[0]);
const ORDER = `INSERT INTO orders SELECT id, $1, now(), now(), 1, 15000, 'paid', 'ORD-' || id FROM (SELECT nextval('order_ids') AS id) RETURNING id`;
const ITEM = 'INSERT INTO order_item VALUES ($1, $1, 7, $2, 15000)';
const saveOrder = async (m, customer, quantity) => {
  const [{ id }] = await m.query(ORDER, [customer]);
  await m.query(ITEM, [id, quantity]);
};
const saveWith = async (s, customer, quantity) => {
  const { id } = await s.one(ORDER, [customer]);
  await s.rows(ITEM, [id, quantity]);
};
const total = async (customer) => Number(Object.values(await watch.one(COUNT, [customer]))[0]);

const reset = async () => {
  await watch.rows('TRUNCATE orders, order_item, stock_row');
  await watch.rows(`ALTER SEQUENCE order_ids RESTART WITH ${OLD_ROWS + 1}`);
  await watch.rows(`INSERT INTO orders SELECT n, n * 2, now(), now(), 1, 15000, 'paid', 'ORD-' || n FROM generate_series(1, ${OLD_ROWS}) n`);
  await watch.rows(`INSERT INTO order_item SELECT n, n, 1 + n % 1000, 1, 15000 FROM generate_series(1, ${OLD_ROWS}) n`);
  await watch.rows('INSERT INTO stock_row VALUES (7, 100)');
  await watch.rows('DROP INDEX IF EXISTS orders_customer, order_item_order');
  await watch.rows('CREATE INDEX orders_customer ON orders (customer_id)');
  await watch.rows('CREATE INDEX order_item_order ON order_item (order_id)');
  await watch.rows('VACUUM ANALYZE orders, order_item');
  sent.length = 0;
};

class OverLimit extends Error {}
const ended = (promise) => promise.then(() => 'ok', (error) => error.code ?? error.constructor.name);
const failedAt = () => sent.filter((s) => s.failed).map((s) => [s.text.trim().split(/\s/)[0], s.failed]);
const sentBy = (text) => sent.filter((s) => s.text.startsWith(text)).length;

// 원고의 콜백 둘을 첫 시도에서만 겹친다. 둘 다 센 뒤에 넣고, B는 A가 커밋한 뒤에 커밋한다.
const overlap = async (customers, quantity) => {
  await reset();
  const [counted, saved, tries] = [new Set(), new Set(), { A: [], B: [] }];
  const finished = {};
  const buyer = (name) => bookPurchase({
    OverLimit, runAgain,
    countBought: async (m, customer) => {
      const n = await countBought(m, customer);
      tries[name].push(n);
      counted.add(name);
      await waitUntil(() => counted.size === 2, '둘 다 셈');
      return n;
    },
    saveOrder: async (m, customer, many) => {
      await saveOrder(m, customer, many);
      saved.add(name);
      await waitUntil(() => saved.size === 2, '둘 다 넣음');
      if (name === 'B') await finished.A;
    },
  });
  finished.A = ended(buyer('A')(db, customers[0], quantity));
  finished.B = ended(buyer('B')(db, customers[1], quantity));
  const ends = [await finished.A, await finished.B];
  return { ends, tries, failed: failedAt(), begins: sentBy('START TRANSACTION'), totals: [await total(customers[0]), await total(customers[1])] };
};

// 시도할 때마다 옆 회원이 먼저 커밋한다.
const always = async (limit) => {
  await reset();
  let tries = 0;
  const end = await ended(runAgain(db, 'SERIALIZABLE', async (m) => {
    tries += 1;
    await countBought(m, NEAR[0]);
    await other.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await other.one(COUNT, [NEAR[1]]);
    await saveWith(other, NEAR[1], 1);
    await saveOrder(m, NEAR[0], 1);
    await other.rows('COMMIT');
  }, limit));
  return { end, tries, sold: await total(NEAR[0]), failed: failedAt() };
};

// 상대가 이미 커밋한 뒤에 넣는다.
const late = async () => {
  await reset();
  const end = await ended(db.transaction('SERIALIZABLE', async (m) => {
    await countBought(m, NEAR[0]);
    await other.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await other.one(COUNT, [NEAR[1]]);
    await saveWith(other, NEAR[1], 1);
    await other.rows('COMMIT');
    await saveOrder(m, NEAR[0], 1);
  }));
  return { end, failed: failedAt() };
};

const businessError = async (sql) => {
  await reset();
  let tries = 0;
  const end = await ended(runAgain(db, 'SERIALIZABLE', async (m) => { tries += 1; await m.query(sql); }));
  return { end, tries };
};

// 첫 시도에서만 두 행을 반대 순서로 고쳐 데드락을 만든다. 상대의 검사 시간을 길게 두어 이쪽이 끝나게 한다.
const deadlock = async (level) => {
  await reset();
  await watch.rows('INSERT INTO stock_row VALUES (8, 100)');
  const sell = (id) => `UPDATE stock_row SET quantity = quantity - 1 WHERE product_id = ${id}`;
  let tries = 0;
  const end = await ended(runAgain(db, level, async (m) => {
    tries += 1;
    if (tries > 1) return m.query(sell(7));
    await other.rows("BEGIN; SET LOCAL deadlock_timeout = '20s'");
    await other.rows(sell(8));
    await m.query(sell(7));
    const pending = other.rows(sell(7));
    await waitBlocked(watch, other.pid);
    const failed = await outcome(m.query(sell(8)).then(() => ({ rows: [] })));
    if (failed.code !== '40P01') throw new Error(`데드락이 아님: ${failed.code}`);
    // 롤백되면 상대가 이어 간다.
    pending.then(() => other.rows('ROLLBACK'));
    throw Object.assign(new Error('deadlock'), { code: failed.code });
  }));
  return { end, tries };
};

// 콜백 밖에서 센 값을 넘긴다.
const countedOutside = async () => {
  await reset();
  const seen = [await countBought(db.manager, NEAR[0]), await countBought(db.manager, NEAR[0])];
  let saved = 0;
  const buy = (n) => runAgain(db, 'SERIALIZABLE', async (m) => {
    if (n + 2 > 2) throw new OverLimit();
    await saveOrder(m, NEAR[0], 2);
    saved += 1;
    await waitUntil(() => saved >= 2, '둘 다 넣음');
  });
  const ends = await Promise.all(seen.map((n) => ended(buy(n))));
  return { seen, ends, sold: await total(NEAR[0]), failed: failedAt() };
};

// 바깥은 그대로 두고 안쪽 transaction()만 두 번 실행한다.
const innerAgain = async (conflict, work) => {
  await reset();
  const codes = [];
  const outer = await ended(db.transaction('SERIALIZABLE', async (m) => {
    await countBought(m, NEAR[0]);
    await conflict();
    for (let n = 0; n < 2; n += 1) codes.push((await outcome(m.transaction((inner) => work(inner)).then(() => ({ rowCount: 0, rows: [] })))).code ?? 'ok');
    throw new OverLimit();
  }));
  return { codes, outer, savepoints: sentBy('SAVEPOINT'), begins: sentBy('START TRANSACTION') };
};
const neighborCommits = async () => {
  await other.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
  await other.one(COUNT, [NEAR[1]]);
  await saveWith(other, NEAR[1], 1);
  await other.rows('COMMIT');
};
const SELL = 'UPDATE stock_row SET quantity = quantity - 1 WHERE product_id = 7';

const innerLevel = () => db.transaction(async (m) => {
  const inner = await m.transaction('SERIALIZABLE', (x) => x.query('SHOW transaction_isolation'));
  return inner[0].transaction_isolation;
});

// 첫 시도에서 읽은 엔티티를 다시 쓰거나 새로 읽는다. 그사이 다른 요청이 값을 200으로 고친다.
const entity = async (keep) => {
  await watch.rows('CREATE TABLE IF NOT EXISTS note (id int PRIMARY KEY, title text, price int)');
  await watch.rows('TRUNCATE note');
  await watch.rows("INSERT INTO note VALUES (1, '옛 이름', 100)");
  let kept;
  let tries = 0;
  await runAgain(db, 'SERIALIZABLE', async (m) => {
    tries += 1;
    const read = await m.findOneByOrFail(Note, { id: 1 });
    kept = keep && kept ? kept : read;
    if (tries === 1) await other.rows('UPDATE note SET price = 200 WHERE id = 1');
    kept.title = '새 이름';
    await m.save(Note, kept);
  });
  return { tries, ...await watch.one('SELECT title, price FROM note') };
};

// 가장 큰 번호를 읽고 1을 더해 넣는다.
const nextNumber = async (level) => {
  await watch.rows('CREATE TABLE IF NOT EXISTS receipt (no int PRIMARY KEY)');
  await watch.rows('TRUNCATE receipt');
  await watch.rows('INSERT INTO receipt SELECT generate_series(1, 1000)');
  const mine = await session('mine');
  for (const s of [mine, other]) await s.rows(`BEGIN ISOLATION LEVEL ${level}`);
  const next = [];
  for (const s of [mine, other]) next.push((await s.one('SELECT max(no) + 1 AS n FROM receipt')).n);
  await other.rows('INSERT INTO receipt VALUES ($1)', [next[1]]);
  await other.rows('COMMIT');
  const { code, message } = await mine.run('INSERT INTO receipt VALUES ($1)', [next[0]]);
  await mine.run('ROLLBACK');
  await mine.end();
  return { code, message };
};

// 쓰는 SERIALIZABLE 트랜잭션이 열려 있을 때 읽기 전용을 시작한다.
const readOnly = async (mode) => {
  await reset();
  await other.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
  await saveWith(other, NEAR[1], 1);
  const reader = await session('reader');
  await reader.rows(`BEGIN ISOLATION LEVEL SERIALIZABLE READ ONLY${mode}`);
  let done = false;
  const reading = reader.run(COUNT, [NEAR[0]]).then((r) => { done = true; return r; });
  const waiting = async () => (await watch.one('SELECT wait_event FROM pg_stat_activity WHERE pid = $1', [reader.pid])).wait_event === 'SafeSnapshot';
  const state = await waitUntil(async () => (done && 'read') || (await waiting() && 'waiting'), '읽기 전용의 첫 조회');
  await other.rows('COMMIT');
  const { ok } = await reading;
  const locks = await watch.rows(`SELECT 1 FROM pg_locks WHERE mode = 'SIReadLock' AND pid = $1`, [reader.pid]);
  await reader.end();
  return { state, ok, locks: locks.length };
};

// 원고의 조회로 기억한 자리를 센다.
const diagnose = async () => {
  await reset();
  const query = codeOf('기억한 자리를');
  const noise = await session('noise');
  const none = (await watch.rows(query)).length;
  const kinds = async () => {
    await other.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await other.one(COUNT, [5000]);
    await noise.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await noise.rows('SELECT count(*) FROM order_item');
    const rows = await watch.rows(query);
    for (const s of [other, noise]) await s.rows('ROLLBACK');
    const of = (s) => rows.filter((r) => r.pid === s.pid).map((r) => [r.rel, r.locktype]);
    return { order: of(other), noise: of(noise) };
  };
  // 남의 트랜잭션이 열려 있으면, 커밋한 앞 트랜잭션의 기억이 같은 pid로 남는다.
  await noise.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
  await noise.one(COUNT, [4000]);
  for (const end of ['COMMIT', '']) {
    await other.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await other.one(COUNT, [5000]);
    await other.rows('INSERT INTO stock_row VALUES ($1, 1)', [end ? 901 : 902]);
    if (end) await other.rows(end);
  }
  const [{ vxid: current }] = await other.rows("SELECT virtualtransaction AS vxid FROM pg_locks WHERE locktype = 'virtualxid' AND pid = pg_backend_pid()");
  const vxids = [...new Set((await watch.rows(query)).filter((r) => r.pid === other.pid).map((r) => r.vxid))];
  const latest = vxids.toSorted((x, y) => x.split('/')[1] - y.split('/')[1]).at(-1);
  for (const s of [other, noise]) await s.rows('ROLLBACK');
  await watch.rows('DELETE FROM stock_row WHERE product_id = 901');
  const lingering = { vxids: vxids.length, latestIsCurrent: latest === current };
  const indexed = await kinds();
  await watch.rows('DROP INDEX orders_customer');
  const scanned = await kinds();
  await noise.end();
  return { none, lingering, indexed, scanned };
};

// 콜백 안에서 INSERT의 40001을 잡고 넘어간다. check는 콜백의 끝에서 한 번 더 보내는 문장이다.
const swallowed = async (check) => {
  await reset();
  let tries = 0;
  let caught;
  const end = await ended(runAgain(db, 'SERIALIZABLE', async (m) => {
    tries += 1;
    await countBought(m, NEAR[0]);
    await neighborCommits();
    caught = (await outcome(saveOrder(m, NEAR[0], 1).then(() => ({ rows: [] })))).code;
    await check(m);
  }));
  return { end, tries, caught, sold: await total(NEAR[0]) };
};

// REPEATABLE READ에서 읽은 행을 첫 시도에서만 상대가 먼저 고친다.
const repeatableRead = async () => {
  await reset();
  let tries = 0;
  const end = await ended(runAgain(db, 'REPEATABLE READ', async (m) => {
    tries += 1;
    await m.query('SELECT quantity FROM stock_row WHERE product_id = 7');
    if (tries === 1) await other.rows(SELL);
    await m.query(SELL);
  }));
  return { end, tries, failed: failedAt(), left: (await watch.one('SELECT quantity FROM stock_row WHERE product_id = 7')).quantity };
};

// 콜백 안에서 같은 함수를 다시 부르고, 바깥을 롤백한다.
const nestedRun = async () => {
  await reset();
  const end = await ended(runAgain(db, 'SERIALIZABLE', async () => {
    await runAgain(db, 'SERIALIZABLE', (inner) => saveOrder(inner, NEAR[0], 1));
    throw new OverLimit();
  }));
  return { end, sold: await total(NEAR[0]), begins: sentBy('START TRANSACTION') };
};

// 주문을 넣은 뒤 커밋하기 전에 오류가 난다.
const broken = async (fail) => {
  await reset();
  let tries = 0;
  const end = await ended(runAgain(db, 'SERIALIZABLE', async (m) => { tries += 1; await saveOrder(m, NEAR[0], 1); await fail(m); }));
  return { end, tries, sold: await total(NEAR[0]) };
};
const cutConnection = async (m) => {
  const [{ pid }] = await m.query('SELECT pg_backend_pid() AS pid');
  await watch.rows('SELECT pg_terminate_backend($1)', [pid]);
  await m.query('SELECT 1');
};
// 커밋은 됐는데 답을 받지 못한 것처럼 만든다. 그런 요청을 그대로 다시 보내면 어떻게 되는지도 본다.
const lostReply = async () => {
  await reset();
  let sent = 0;
  const cut = { transaction: async (level, work) => { sent += 1; await db.transaction(level, work); throw new Error('Connection terminated unexpectedly'); } };
  const buy = () => ended(runAgain(cut, 'SERIALIZABLE', (m) => saveOrder(m, NEAR[0], 1)));
  const first = { end: await buy(), sent, sold: await total(NEAR[0]) };
  await buy();
  return { first, twice: await total(NEAR[0]) };
};

// 읽은 행의 수에 따라 orders에서 기억한 것의 종류를 센다.
const remembered = async (ids) => {
  await other.rows('BEGIN ISOLATION LEVEL SERIALIZABLE');
  await other.rows('SET LOCAL enable_seqscan = off');
  for (const id of ids) await other.rows('SELECT status FROM orders WHERE id = $1', [id]);
  const kinds = await watch.rows(`SELECT locktype, count(*)::int AS n FROM pg_locks WHERE mode = 'SIReadLock' AND relation = 'orders'::regclass GROUP BY 1 ORDER BY 1`);
  await other.rows('ROLLBACK');
  return kinds.map(({ locktype, n }) => [locktype, n]);
};
const merged = async () => {
  await reset();
  const spread = (n) => Array.from({ length: n }, (_, i) => 1 + i * 300);
  return { two: await remembered([1, 2]), three: await remembered([1, 2, 3]), apart31: await remembered(spread(31)), apart32: await remembered(spread(32)) };
};

const SCENES = {
  neighbor: () => overlap(NEAR, 1), mine: () => overlap([NEAR[0], NEAR[0]], 2),
  stop: () => always(3), stopDefault: () => always(), late,
  unique: () => businessError('INSERT INTO stock_row VALUES (7, 1)'),
  check: () => businessError('INSERT INTO stock_row VALUES (8, -1)'),
  countedOutside, deadlock: () => deadlock('SERIALIZABLE'), deadlockRc: () => deadlock('READ COMMITTED'),
  repeatableRead, swallowed: () => swallowed(async () => {}), swallowedChecked: () => swallowed((m) => m.query('SELECT 1')),
  nestedRun, timedOut: () => broken((m) => m.query("SET LOCAL statement_timeout = '50ms'; SELECT pg_sleep(5)")), cutOff: () => broken(cutConnection),
  lostReply, merged,
  innerInsert: () => innerAgain(neighborCommits, (m) => saveOrder(m, NEAR[0], 1)),
  innerUpdate: () => innerAgain(() => other.rows(SELL), (m) => m.query(SELL)),
  innerLevel, entityKept: () => entity(true), entityRead: () => entity(false),
  numberRc: () => nextNumber('READ COMMITTED'), numberSer: () => nextNumber('SERIALIZABLE'),
  readOnly: () => readOnly(''), deferrable: () => readOnly(' DEFERRABLE'), diagnose,
};
const names = process.argv.slice(2);
const results = {};
for (const name of names.length ? names : Object.keys(SCENES)) results[name] = await SCENES[name]();
report(results);
process.exit(0);
