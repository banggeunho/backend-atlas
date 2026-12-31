// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { inTransaction, named, openDatabases } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/08-external-state');
const sql = named(book.codeOf('신호를 적고 하나씩 확인하기'));
const meaningOf = new Function(`${book.codeOf('결제사의 상태를 우리 상태로')}; return meaningOf;`)();
const OUR = 'order-4127-1';

const open = async () => {
  const { order_db: db } = await openDatabases({
    order_db: `CREATE TABLE payment (our_id text PRIMARY KEY, order_id bigint NOT NULL, state text NOT NULL DEFAULT 'requesting', check_no int NOT NULL DEFAULT 0, check_at timestamptz);
      CREATE TABLE webhook (event_id text PRIMARY KEY, our_id text NOT NULL);`,
  });
  await db.rows(`INSERT INTO payment (order_id, our_id, check_at) VALUES (4127, $1, now() + interval '1 minute')`, [OUR]);
  return db;
};
const stateOf = async (db) => (await db.one('SELECT state FROM payment')).state;

// 웹훅 하나를 받는다. 처음 보는 것만 신호를 적는다.
const receive = (db, eventId) => inTransaction(db, async () => {
  const saved = await db.run('INSERT INTO webhook VALUES ($1, $2) ON CONFLICT DO NOTHING', [eventId, OUR]);
  if (saved.count) await db.rows(sql.signal, [OUR]);
});
const begin = async (db) => (await db.rows(sql.startCheck))[0];
const finish = async (db, check, theirs) => {
  const state = meaningOf(theirs);
  const open = ['requesting', 'unknown'].includes(state);
  return (await db.run(sql.finishCheck, [check.our_id, check.check_no, state, open ? new Date(Date.now() + 60_000) : null])).count;
};
const checkAll = async (db, psp) => { for (let check = await begin(db); check; check = await begin(db)) await finish(db, check, psp.state); };

const NEXT = { requesting: ['paid', 'failed', 'refunded'], paid: ['refunded'], refunded: ['paid'] };
const writers = {
  async asIs(db, _check, theirs) { await db.rows('UPDATE payment SET state = $1', [meaningOf(theirs)]); },
  async moves(db, _check, theirs) {
    const to = meaningOf(theirs);
    await db.rows('UPDATE payment SET state = $1 WHERE state = ANY($2)', [to, Object.keys(NEXT).filter((from) => NEXT[from].includes(to))]);
  },
  finish,
};

const scenes = {
  async paths() {
    const rows = [];
    for (const lost of [[], ['answer'], ['webhook'], ['answer', 'webhook']]) {
      const cells = [];
      for (const used of [['answer'], ['answer', 'webhook'], ['answer', 'webhook', 'poll']]) {
        const db = await open();
        const psp = { state: 'DONE' };
        const works = (path) => used.includes(path) && !lost.includes(path);
        if (works('answer')) await db.rows(sql.signal, [OUR]);
        if (works('webhook')) await receive(db, 'evt_1');
        if (works('poll')) await db.rows(`UPDATE payment SET check_at = check_at - interval '2 minutes'`);
        await checkAll(db, psp);
        cells.push(await stateOf(db));
        await db.end();
      }
      rows.push(cells);
    }
    return rows;
  },
  // 먼저 물은 쪽의 답이 늦게 온다.
  async overlap() {
    const rows = [];
    for (const [before, after] of [['DONE', 'CANCELED'], ['CANCELED', 'DONE']]) {
      const cells = [];
      for (const write of Object.values(writers)) {
        const db = await open();
        const psp = { state: before };
        await db.rows('UPDATE payment SET state = $1', [meaningOf(before)]);
        await db.rows(sql.signal, [OUR]);
        const first = await begin(db);
        const late = psp.state;
        psp.state = after;
        await db.rows(sql.signal, [OUR]);
        const second = await begin(db);
        await write(db, second, psp.state);
        await write(db, first, late);
        cells.push([await stateOf(db), meaningOf(after)]);
        await db.end();
      }
      rows.push(cells);
    }
    return rows;
  },
  // 묻고 있는 사이에 온 신호는 사라지지 않는다.
  async signalWhileAsking() {
    const db = await open();
    const psp = { state: 'DONE' };
    await db.rows(sql.signal, [OUR]);
    const check = await begin(db);
    const old = psp.state;
    psp.state = 'CANCELED';
    await receive(db, 'evt_2');
    const wrote = await finish(db, check, old);
    await checkAll(db, psp);
    return { wrote, state: await stateOf(db) };
  },
  // 같은 웹훅이 두 번 와도 신호는 한 번이다. 모르는 상태는 실패가 아니다.
  async repeat() {
    const db = await open();
    await receive(db, 'evt_1');
    await receive(db, 'evt_1');
    const { check_no: checkNo } = await db.one('SELECT check_no FROM payment');
    await checkAll(db, { state: 'SOMETHING_NEW' });
    const { state, waiting } = await db.one('SELECT state, check_at IS NOT NULL AS waiting FROM payment');
    return { checkNo, state, waiting };
  },
  // 작업이 확인을 가져간 뒤 꺼져도 시각이 되면 다른 작업이 다시 가져간다. 다시 결제한 행은 건드리지 않는다.
  async takenThenGone() {
    const db = await open();
    await db.rows(`INSERT INTO payment (order_id, our_id) VALUES (4127, 'order-4127-2')`);
    await db.rows(sql.signal, [OUR]);
    await begin(db);
    const tooEarly = await begin(db);
    await db.rows(`UPDATE payment SET check_at = check_at - interval '2 minutes'`);
    await checkAll(db, { state: 'DONE' });
    const rows = await db.rows('SELECT our_id, state FROM payment ORDER BY our_id');
    return { tooEarly: tooEarly ?? null, states: rows.map((row) => row.state) };
  },
  // 확인하는 작업 둘이 같은 결제를 함께 가져가지 않는다.
  async twoWorkers() {
    const db = await open();
    await db.rows(sql.signal, [OUR]);
    const other = await session('other', { database: 'order_db' });
    const taken = await Promise.all([begin(db), begin(other)]);
    return taken.filter(Boolean).length;
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
