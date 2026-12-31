// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { inTransaction, named, openDatabases, Stopped, untilStopped } from '../dtx-common/databases.mjs';
import { askCharge, startPsp } from '../dtx-common/psp.mjs';
import { report, session } from '../tx-common/session.mjs';
import { voucherPsp } from './voucher.mjs';

const book = openChapter('distributed-transactions/07-stuck-states');
const sql = { ...named(book.codeOf('기한이 지난 결제 닫기')), ...named(book.codeOf('닫힌 뒤에 온 입금')) };
const ID = 4203;

const open = async () => {
  const { order_db: db } = await openDatabases({
    order_db: `CREATE TABLE step_result (name text PRIMARY KEY, result jsonb NOT NULL); ${book.codeOf('입금을 기다리는 결제')}`,
  });
  return db;
};
const accept = (db, id = ID, ago = '10 minutes') => db.rows(`INSERT INTO cash_payment (order_id, due_at, next_at) VALUES ($1, now() - $2::interval, now() - $2::interval + interval '5 minutes')`, [id, ago]);
const stateOf = async (db, id = ID) => (await db.one('SELECT state FROM cash_payment WHERE order_id = $1', [id])).state;
const changed = async (db, name, id = ID) => (await db.run(sql[name], [id])).count === 1;
const notified = async (db, id = ID) => { if (!await changed(db, 'markPaid', id)) await changed(db, 'markLate', id); };
const makeDue = (db) => db.rows(`UPDATE cash_payment SET next_at = now() - interval '1 second'`);

const settle = async (db, psp) => {
  const [row] = await db.rows(sql.takeOverdue);
  if (!row) return;
  const answer = await psp.close();
  if (answer === 'closed') await changed(db, 'markClosed');
  if (answer === 'paid') await changed(db, 'markPaid');
};
// 기한이 지난 주문을 처리하는 세 방법. between은 물어본(또는 닫으려 한) 바로 뒤에 일어나는 일이다.
const giveUp = (db) => db.rows(`UPDATE cash_payment SET state = 'closed' WHERE order_id = $1 AND state = 'waiting'`, [ID]);
const ways = {
  async time(db, psp, between) { await giveUp(db); between(); },
  async ask(db, psp, between) {
    const answer = await psp.look();
    if (answer !== 'paid') await giveUp(db); else await changed(db, 'markPaid');
    between();
  },
  async close(db, psp, between) {
    await settle(db, psp);
    between();
    await makeDue(db);
    await settle(db, psp);
  },
};
const deposits = {
  never: () => () => {},
  before: (psp) => { psp.deposit(); return () => {}; },
  // 물어본 뒤, 닫기 요청이 닿기 전
  afterAsk: (psp) => { const { close } = psp; psp.close = async () => { psp.deposit(); return close(); }; return () => psp.deposit(); },
  whileClosing: (psp) => { psp.loseNextClose(); return () => psp.deposit(); },
};

const together = async (first, second) => {
  const other = await session('other', { database: 'order_db' });
  const results = await Promise.all([first, second(other)]);
  await other.end();
  return results;
};

const scenes = {
  async deposit() {
    const rows = [];
    for (const when of Object.values(deposits)) {
      const cells = [];
      for (const way of Object.values(ways)) {
        const db = await open();
        const psp = voucherPsp();
        await accept(db);
        await way(db, psp, when(psp));
        if (psp.paid()) await notified(db);
        cells.push(await stateOf(db));
        await db.end();
      }
      rows.push(cells);
    }
    return rows;
  },
  // 알림이 네 자리에 끼어들어도 돈을 받은 주문이 닫힘으로 끝나지 않는다.
  async notice() {
    const results = [];
    for (const place of ['beforeTake', 'beforeClose', 'afterAnswer', 'afterAll']) {
      const db = await open();
      const psp = voucherPsp();
      await accept(db);
      const arrive = async (here) => { if (here === place) await notified(db); };
      psp.deposit();
      await arrive('beforeTake');
      const [row] = await db.rows(sql.takeOverdue);
      await arrive('beforeClose');
      const answer = row ? await psp.close() : null;
      await arrive('afterAnswer');
      if (answer === 'paid') await changed(db, 'markPaid');
      await arrive('afterAll');
      results.push(await stateOf(db));
      await db.end();
    }
    return results;
  },
  // 작업 둘이 함께 가져가도 서로 다른 행이고, 끝난 행과 아직 이른 행은 가져가지 않는다.
  async take() {
    const db = await open();
    for (const [id, ago] of [[1, '1 hour'], [2, '2 hours'], [3, '1 minute']]) await accept(db, id, ago);
    const take = (one) => inTransaction(one, () => one.rows(sql.takeOverdue));
    const taken = await together(take(db), take);
    return { taken: taken.flat().map((row) => Number(row.order_id)).sort(), more: (await db.rows(sql.takeOverdue)).length };
  },
  async late() {
    const db = await open();
    await accept(db);
    await settle(db, voucherPsp());
    const closed = await stateOf(db);
    await notified(db);
    return [closed, await stateOf(db)];
  },
  // closing으로 두 번 가져가도 entered_at은 처음 그대로다.
  async entered() {
    const db = await open();
    await accept(db);
    const take = async () => {
      await db.rows(sql.takeOverdue);
      return db.one('SELECT entered_at::text AS entered, next_at::text AS next FROM cash_payment');
    };
    const first = await take();
    await makeDue(db);
    const second = await take();
    return { sameEntered: first.entered === second.entered, nextMoved: first.next < second.next };
  },
  async engine() {
    const rows = [];
    for (const place of ['before', 'between', 'after']) {
      const cells = [];
      for (const keyed of [false, true]) {
        const db = await open();
        const psp = await startPsp();
        let calls = 0;
        let crash = place;
        const stop = (here) => { if (crash === here) { crash = null; throw new Stopped(here); } };
        const read = async (name) => (await db.rows('SELECT result FROM step_result WHERE name = $1', [name]))[0];
        const save = async (name, result) => {
          if (name === 'charge') stop('between');
          await db.rows('INSERT INTO step_result VALUES ($1, $2)', [name, JSON.stringify(result)]);
          if (name === 'charge') stop('after');
        };
        const chargeCard = async () => {
          stop('before');
          calls += 1;
          return (await askCharge(psp.url, keyed ? 'order-4203' : `try-${calls}`, { orderId: ID, amount: 48000 })).body;
        };
        const order = new Function('read', 'save', 'holdStock', 'chargeCard', 'requestShip', `${book.codeOf('엔진이 단계를 다루는 방법')}\nreturn order;`)(read, save, async () => 'held', chargeCard, async () => 'asked');
        await untilStopped(order);
        await order();
        cells.push({ calls, paid: psp.paidFor(ID) });
        psp.close();
        await db.end();
      }
      rows.push(cells);
    }
    return rows;
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
