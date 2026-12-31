// 4장의 재고 서버. 원고의 SQL을 이름으로 받아 한 동작을 한 트랜잭션으로 실행한다.
import { inTransaction, named } from './databases.mjs';

export const stockSchema = (book) => `CREATE TABLE stock (product_id int PRIMARY KEY, on_hand int NOT NULL, held int NOT NULL DEFAULT 0); ${book.codeOf('재고 예약을 적는 표')}`;

export const stockServer = (book) => {
  const sql = { ...named(book.codeOf('예약하기')), ...named(book.codeOf('예약 취소하기')), ...named(book.codeOf('결제를 시작한다고 알리기')), ...named(book.codeOf('예약 확정하기')), ...named(book.codeOf('기한이 지난 예약 풀기')) };
  const changed = async (db, name, params) => (await db.run(sql[name], params)).rows ?? [];
  class SoldOut extends Error {}
  return {
    reserve: async (db, { id, product, quantity }) => {
      try {
        return await inTransaction(db, async () => {
          const saved = await db.run(sql.saveHold, [id, product, quantity]);
          if (saved.count === 0) {
            const before = await db.one(sql.readHold, [id]);
            return before.state !== 'cancelled' && before.product_id === product && before.quantity === quantity;
          }
          if ((await db.run(sql.holdStock, [product, quantity])).count === 0) throw new SoldOut();
          return true;
        });
      } catch (error) { if (error instanceof SoldOut) return false; throw error; }
    },
    cancel: (db, { id, product, quantity }) => inTransaction(db, async () => {
      if ((await db.run(sql.saveCancel, [id, product, quantity])).count === 1) return;
      for (const row of await changed(db, 'cancelHold', [id])) await db.rows(sql.releaseStock, [row.product_id, row.quantity]);
    }),
    failPaying: (db, { id }) => inTransaction(db, async () => {
      for (const row of await changed(db, 'failPaying', [id])) await db.rows(sql.releaseStock, [row.product_id, row.quantity]);
    }),
    startPaying: async (db, { id }) => (await db.run(sql.startPaying, [id])).count === 1,
    confirm: (db, { id }) => inTransaction(db, async () => {
      for (const row of await changed(db, 'confirmHold', [id])) await db.rows(sql.shipStock, [row.product_id, row.quantity]);
      return (await db.one(sql.readHold, [id]))?.state === 'confirmed';
    }),
    expire: (db) => inTransaction(db, async () => {
      const rows = await changed(db, 'expireHolds');
      for (const row of rows) await db.rows(sql.releaseStock, [row.product_id, row.quantity]);
      return rows.length;
    }),
  };
};
