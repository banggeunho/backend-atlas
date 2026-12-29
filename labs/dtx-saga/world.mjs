// 주문 4127번의 세계: 재고, 포인트, 결제사, 발송. 5장과 0장이 함께 쓴다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { openDatabases } from '../dtx-common/databases.mjs';
import { askCharge, cancelCharge, startPsp } from '../dtx-common/psp.mjs';
import { moveSchema, mover, sagaSchema } from './saga.mjs';

export const book = openChapter('distributed-transactions/05-saga');
export const ID = 4127;
export const STEPS = ['stock', 'point', 'card', 'ship'];
const PRICE = { stock: 1, point: 3000 };

export const world = async ({ points = 10000, declined = false } = {}) => {
  const dbs = await openDatabases({ order_db: sagaSchema(book), stock_db: moveSchema, point_db: moveSchema });
  await dbs.stock_db.rows('INSERT INTO stock VALUES (7, 10)');
  await dbs.point_db.rows('INSERT INTO stock VALUES (7, $1)', [points]);
  const psp = await startPsp();
  if (declined) psp.decline(ID);
  const shipped = new Set();
  const { take, putBack } = mover(book);
  const callsWith = (stock, point) => ({
    stock: { go: () => take(stock, ID, PRICE.stock), undo: () => putBack(stock, ID, PRICE.stock) },
    point: { go: () => take(point, ID, PRICE.point), undo: () => putBack(point, ID, PRICE.point) },
    card: {
      async go() {
        const answer = await askCharge(psp.url, `order-${ID}`, { orderId: ID, amount: 45000 });
        return { 200: 'done', 402: 'refused' }[answer?.status] ?? 'unknown';
      },
      // 404는 앞서 확실히 거절된 결제일 때만 끝난 것으로 볼 수 있다.
      async undo() { return [200, 404].includes(await cancelCharge(psp.url, ID)); },
    },
    ship: { async go() { shipped.add(ID); return 'done'; } },
  });
  const quantity = async (db) => (await db.one('SELECT quantity FROM stock')).quantity;
  return {
    ...dbs, psp, shipped, callsWith, calls: callsWith(dbs.stock_db, dbs.point_db),
    numbers: async () => [await quantity(dbs.stock_db), await quantity(dbs.point_db)],
    close: async () => { psp.close(); for (const db of Object.values(dbs)) await db.end(); },
  };
};
