// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { inTransaction, named, openDatabases } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/09-cancel-refund');
const sql = named(book.codeOf('환불을 시작하기'));
const ID = 4127;

const open = async () => {
  const { order_db: db } = await openDatabases({ order_db: `CREATE TABLE payment (order_id bigint PRIMARY KEY, amount int NOT NULL, point int NOT NULL); ${book.codeOf('환불을 적는 표')}` });
  await db.rows('INSERT INTO payment VALUES ($1, 45000, 3000)', [ID]);
  return db;
};
// 결제사: 키마다 한 번, 결제한 금액 안에서만 돌려준다.
const refundPsp = () => {
  const keys = new Map();
  const total = () => [...keys.values()].reduce((sum, amount) => sum + amount, 0);
  return { total, refund: (key, amount) => { if (!keys.has(key) && total() + amount <= 45000) keys.set(key, amount); } };
};

// 이미 있는 환불이면 새로 만들지 않고, 새 환불만 수단의 한도를 본다.
const startIn = async (db, { returnNo, amount, method = 'card' }) => {
  const payment = await db.one(sql.lockPayment, [ID]);
  const [before] = await db.rows(sql.findRefund, [returnNo, method]);
  if (before) return before.amount === amount ? 'exists' : 'mismatch';
  const { used } = await db.one(sql.usedAmount, [ID, method === 'point']);
  if (used + amount > (method === 'point' ? payment.point : payment.amount)) return 'over';
  await db.rows(sql.saveRefund, [ID, returnNo, method, amount]);
  return 'saved';
};
const start = (db, order) => inTransaction(db, () => startIn(db, order));

const guards = {
  async key(db, psp, { amount }) { psp.refund(crypto.randomUUID(), amount); },
  async sameAmount(db, psp, { amount }) { psp.refund(`${ID}-${amount}`, amount); },
  async returnNo(db, psp, order) { 
    if (await start(db, order) !== 'saved') return;
    const { id } = await db.one('SELECT id FROM refund WHERE return_no = $1', [order.returnNo]);
    psp.refund(`refund-${id}`, order.amount);
  },
};

const pair = async (db, act, first, second) => {
  const other = await session('other', { database: 'order_db' });
  const results = await Promise.all([act(db, first), act(other, second)]);
  await other.end();
  return results;
};

const scenes = {
  async clicks() {
    const rows = [];
    for (const guard of Object.values(guards)) {
      const cells = [];
      for (const second of ['R-77', 'R-78']) {
        const db = await open();
        const psp = refundPsp();
        await pair(db, (one, order) => guard(one, psp, order), { returnNo: 'R-77', amount: 15000 }, { returnNo: second, amount: 15000 });
        cells.push(psp.total());
        await db.end();
      }
      rows.push(cells);
    }
    return rows;
  },
  // 서로 다른 반품 둘이 겹쳐도 합이 결제 금액을 넘지 않는다.
  async limit() {
    const seen = new Set();
    for (let i = 0; i < 20; i += 1) {
      const db = await open();
      const answers = await pair(db, start, { returnNo: 'R-1', amount: 30000 }, { returnNo: 'R-2', amount: 30000 });
      seen.add(answers.sort().join(' '));
      await db.end();
    }
    return [...seen];
  },
  // 표의 네 행: 끝남, 답 없음, 실패
  async left() {
    const db = await open();
    await start(db, { returnNo: 'R-79', amount: 10000 });
    await db.rows(`UPDATE refund SET state = 'failed'`);
    await start(db, { returnNo: 'R-77', amount: 15000 });
    await db.rows(`UPDATE refund SET state = 'done' WHERE return_no = 'R-77'`);
    await start(db, { returnNo: 'R-78', amount: 15000 });
    const left = 45000 - (await db.one(sql.usedAmount, [ID, false])).used;
    const over = await start(db, { returnNo: 'R-80', amount: 15001 });
    const [afterFailure, byBank] = await inTransaction(db, async () => {
      await db.rows(`UPDATE refund SET state = 'failed' WHERE return_no = 'R-77'`);
      const room = 45000 - (await db.one(sql.usedAmount, [ID, false])).used;
      return [room, await startIn(db, { returnNo: 'R-77', amount: 15000, method: 'bank' })];
    });
    return { left, over, afterFailure, byBank, again: await start(db, { returnNo: 'R-77', amount: 15000, method: 'bank' }) };
  },
  // 같은 반품의 카드와 포인트는 따로 한 행씩이다.
  async methods() {
    const db = await open();
    // 나눠 돌려줄 두 행을 한 트랜잭션에 저장한다.
    const both = () => inTransaction(db, async () => [
      await startIn(db, { returnNo: 'R-90', amount: 20000 }), await startIn(db, { returnNo: 'R-90', amount: 3000, method: 'point' }),
    ]);
    const answers = [...await both(), ...await both()];
    answers.push(await start(db, { returnNo: 'R-90', amount: 1000 }));
    answers.push(await start(db, { returnNo: 'R-91', amount: 3000, method: 'point' }));
    return answers;
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
