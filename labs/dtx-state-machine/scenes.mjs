// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { inTransaction, named, openDatabases } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';
import { makeOrder, randomFrom, shrink } from './orders.mjs';

const book = openChapter('distributed-transactions/06-state-machine');
const sql = { ...named(book.codeOf('상태를 바꾸고 이력 남기기')), ...named(book.codeOf('발송과 환불이 겹칠 때')) };
const NEXT = new Function(`${book.codeOf('허용한 전이만 적은 표')}; return NEXT;`)();
const ID = 4127;

const open = async () => {
  const { order_db: db } = await openDatabases({
    order_db: `CREATE TABLE orders (order_id bigint PRIMARY KEY); CREATE TABLE delivery (order_id bigint PRIMARY KEY, state text NOT NULL DEFAULT 'none'); ${book.codeOf('결제와 이력을 적는 표')}`,
  });
  return db;
};
const seed = async (db, state = 'requesting') => {
  await db.rows('INSERT INTO orders VALUES ($1)', [ID]);
  await db.rows('INSERT INTO delivery VALUES ($1)', [ID]);
  await db.rows('INSERT INTO payment (order_id, state) VALUES ($1, $2)', [ID, state]);
};
const read = (db) => db.one('SELECT attempt, state FROM payment WHERE order_id = $1', [ID]);

// 이벤트를 받는 세 방법
const ways = {
  async none(db, { type }) { await db.rows('UPDATE payment SET state = $2 WHERE order_id = $1', [ID, type]); },
  async prev(db, { type }) {
    const from = Object.keys(NEXT).filter((state) => NEXT[state][type]);
    await db.rows('UPDATE payment SET state = $2 WHERE order_id = $1 AND state = ANY($3)', [ID, type, from]);
  },
  async attempt(db, event) { await apply(db, event); },
};
const apply = async (db, { type, attempt, source = 'webhook' }) => {
  const { state } = await read(db);
  const to = NEXT[state][type];
  const moved = to ? (await db.run(sql.moveState, [ID, attempt, state, to])).count : 0;
  if (moved) { await db.rows(sql.addHistory, [ID, attempt, type, state, to, source]); return 'moved'; }
  const seen = await db.rows('SELECT 1 FROM payment_history WHERE order_id = $1 AND attempt = $2 AND event = $3', [ID, attempt, type]);
  return seen.length ? 'repeat' : 'ask';
};
const retry = async (db) => {
  const { attempt } = await read(db);
  if ((await db.run(sql.startRetry, [ID, attempt])).count === 0) return false;
  await db.rows(sql.addHistory, [ID, attempt + 1, 'retry', 'failed', 'requesting', 'response']);
  return true;
};

// 순서 하나를 넣고 약속 둘을 본다. 결제사의 결과는 outcomes에 따로 둔다.
const breaks = (db, way) => async (order) => {
  await db.rows('BEGIN');
  const outcomes = [];
  const told = new Set();
  const tell = async (attempt) => {
    if (!outcomes.length || attempt > outcomes.length) return;
    told.add(attempt);
    await ways[way](db, { attempt, type: outcomes[attempt - 1] ? 'paid' : 'failed' });
  };
  const pay = async (ok) => {
    if (outcomes.length === 0) await seed(db);
    else if (!await retry(db)) return;
    outcomes.push(ok);
  };
  for (const step of order) await (step.type === 'pay' ? pay(step.ok) : tell(step.attempt));
  for (let i = 1; i <= outcomes.length; i += 1) if (!told.has(i)) await tell(i);
  const paid = outcomes.filter(Boolean).length;
  const now = outcomes.length ? (await read(db)).state : 'none';
  await db.rows('ROLLBACK');
  return paid > 1 || (paid === 1) !== (now === 'paid');
};

// 겹치는 일 둘을 다른 연결로 함께 부른다.
const together = async (db, first, second) => {
  const other = await session('other', { database: 'order_db' });
  const results = await Promise.all([first(db), second(other)]);
  await other.end();
  return results;
};

const scenes = {
  async generated() {
    const db = await open();
    const rows = {};
    for (const way of Object.keys(ways)) {
      const random = randomFrom(4127);
      const broken = breaks(db, way);
      const bad = [];
      for (let i = 0; i < 1000; i += 1) { const order = makeOrder(random); if (await broken(order)) bad.push(order); }
      const small = [];
      for (const order of bad.slice(0, 20)) small.push(await shrink(order, broken));
      small.sort((a, b) => a.length - b.length);
      rows[way] = { count: bad.length, example: small[0] ?? null };
    }
    return rows;
  },
  // 같은 알림 둘이 겹쳐도 이력은 한 줄이다.
  async sameEvent() {
    const db = await open();
    const seen = new Set();
    for (let i = 0; i < 20; i += 1) {
      await db.rows('TRUNCATE orders, delivery, payment, payment_history');
      await seed(db);
      const act = (one) => inTransaction(one, () => apply(one, { type: 'paid', attempt: 1 }));
      const results = await together(db, act, act);
      seen.add([...results.sort(), (await db.rows('SELECT 1 FROM payment_history')).length].join(' '));
    }
    return [...seen];
  },
  async shipOrRefund() {
    const db = await open();
    const ship = async (one) => (await one.run(sql.requestShip, [ID])).count;
    const refund = async (one) => {
      const { count } = await one.run(sql.startRefund, [ID]);
      if (count) await one.rows(sql.addHistory, [ID, 1, 'refund', 'paid', 'refunding', 'response']);
      return count;
    };
    const act = (work) => (one) => inTransaction(one, async () => { await one.rows(sql.lockOrder, [ID]); return work(one); });
    const sums = new Set();
    for (let i = 0; i < 30; i += 1) {
      await db.rows('TRUNCATE orders, delivery, payment, payment_history');
      await seed(db, 'paid');
      const [a, b] = await together(db, act(ship), act(refund));
      sums.add(a + b);
    }
    return [...sums];
  },
  // 2번 시도가 결제된 뒤에 온 이벤트 넷
  async afterPaid() {
    const db = await open();
    await seed(db);
    await inTransaction(db, () => apply(db, { type: 'failed', attempt: 1 }));
    await inTransaction(db, () => retry(db));
    await inTransaction(db, () => apply(db, { type: 'paid', attempt: 2 }));
    const answers = [];
    for (const [type, attempt] of [['paid', 2], ['failed', 1], ['paid', 1], ['failed', 2]]) answers.push(await apply(db, { type, attempt }));
    const events = await db.rows('SELECT attempt, event FROM payment_history ORDER BY id');
    return { answers, now: await read(db), history: events.map(({ attempt, event }) => `${attempt} ${event}`) };
  },
  async check() {
    const db = await open();
    await seed(db, 'paid');
    const answers = {};
    for (const state of ['piad', 'failed', 'refunding']) {
      await db.rows('BEGIN');
      answers[state] = await db.rows('UPDATE payment SET state = $1', [state]).then(() => 'ok', (error) => error.code);
      await db.rows('ROLLBACK');
    }
    return answers;
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
