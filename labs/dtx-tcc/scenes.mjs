// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다. 재고 서버의 예약, 확정, 취소를 여러 순서로 부른다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { openDatabases } from '../dtx-common/databases.mjs';
import { stockSchema, stockServer } from '../dtx-common/stock.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/04-tcc');
const server = stockServer(book);
const ORDER = { id: 4127, product: 7, quantity: 1 };
const OTHER = { id: 4128, product: 7, quantity: 1 };

const open = async (onHand) => {
  const { stock_db: db } = await openDatabases({ stock_db: stockSchema(book) });
  await db.rows('INSERT INTO stock VALUES (7, $1)', [onHand]);
  return db;
};
const numbers = async (db) => { const row = await db.one('SELECT on_hand, held FROM stock'); return [row.on_hand, row.held]; };

// 끝난 예약의 행을 바로 지우는 방법
const forgetful = Object.fromEntries(Object.entries(server).map(([name, act]) => [name, async (db, order) => {
  await act(db, order);
  await db.rows(`DELETE FROM reservation WHERE state IN ('confirmed', 'cancelled')`);
}]));

const orders = [['reserve', 'startPaying', 'confirm'], ['cancel', 'reserve'], ['reserve', 'cancel', 'reserve'], ['reserve', 'startPaying', 'confirm', 'reserve']];

// 결제하는 동안 시간이 지나고, 만료 작업과 다른 손님이 끼어든다.
const guards = {
  async expiryOnly() {},
  async longer(db) { await db.rows(`UPDATE reservation SET expires_at = now() + interval '10 minutes'`); },
  async paying(db) { await server.startPaying(db, ORDER); },
};

const scenes = {
  async arrivals() {
    const rows = [];
    for (const steps of orders) {
      const cells = [];
      for (const way of [forgetful, server]) {
        const db = await open(10);
        for (const step of steps) await way[step](db, ORDER);
        cells.push(await numbers(db));
        await db.end();
      }
      rows.push(cells);
    }
    return rows;
  },
  async expiry() {
    const rows = [];
    for (const [name, guard] of Object.entries(guards)) {
      const cells = [];
      for (const minutes of [1, 30]) {
        const db = await open(1);
        await server.reserve(db, ORDER);
        await guard(db);
        await db.rows('UPDATE reservation SET expires_at = expires_at - make_interval(mins => $1)', [minutes]);
        await server.expire(db);
        await server.reserve(db, OTHER);
        if (name !== 'paying') await db.rows(`UPDATE reservation SET state = 'paying' WHERE order_id = 4127 AND state = 'held'`);
        cells.push(await server.confirm(db, ORDER));
        await db.end();
      }
      rows.push(cells);
    }
    return rows;
  },
  // 주문 둘이 마지막 한 개를 함께 예약한다.
  async last() {
    const db = await open(1);
    const other = await session('other', { database: 'stock_db' });
    const got = await Promise.all([server.reserve(db, ORDER), server.reserve(other, OTHER)]);
    return { got: got.sort(), numbers: await numbers(db), rows: (await db.rows('SELECT 1 FROM reservation')).length };
  },
  // 같은 주문의 예약과 취소가 함께 와도 묶인 것이 남지 않는다.
  async crossing() {
    const results = [];
    for (let i = 0; i < 20; i += 1) {
      const db = await open(10);
      const other = await session('other', { database: 'stock_db' });
      await Promise.all([server.reserve(db, ORDER), server.cancel(other, ORDER)]);
      results.push(String(await numbers(db)));
      await other.end();
      await db.end();
    }
    return [...new Set(results)];
  },
  // 기한이 지난 예약은 결제를 시작할 수 없고, 결제를 시작한 예약은 만료되지 않는다.
  async startOrExpire() {
    const db = await open(10);
    await server.reserve(db, ORDER);
    await server.reserve(db, OTHER);
    const started = await server.startPaying(db, OTHER);
    await db.rows(`UPDATE reservation SET expires_at = now() - interval '1 second'`);
    return { started, late: await server.startPaying(db, ORDER), expired: await server.expire(db), numbers: await numbers(db) };
  },
  // 늦게 온 예약 취소는 결제 중인 예약을 풀지 못하고, 거절이 확실할 때만 풀린다.
  async lateCancel() {
    const db = await open(10);
    await server.reserve(db, ORDER);
    await server.startPaying(db, ORDER);
    await server.cancel(db, ORDER);
    const kept = await numbers(db);
    const different = await server.reserve(db, { ...ORDER, quantity: 2 });
    await server.failPaying(db, ORDER);
    await server.failPaying(db, ORDER);
    return { kept, different, failed: await numbers(db) };
  },
  // 취소 기록을 지운 뒤에 늦은 예약이 오면 다시 묶인다.
  async forgotten() {
    const db = await open(10);
    await server.cancel(db, ORDER);
    await db.rows('DELETE FROM reservation');
    return { reserved: await server.reserve(db, ORDER), numbers: await numbers(db) };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
