// 단계를 적고 이어 가는 사가. 원고의 SQL을 이름으로 꺼내 쓴다.
import { inTransaction, named } from '../dtx-common/databases.mjs';

export const sagaSchema = (book) => book.codeOf('사가를 적는 표');
export const moveSchema = `CREATE TABLE stock (product_id int PRIMARY KEY, quantity int NOT NULL);
CREATE TABLE stock_move (order_id bigint PRIMARY KEY, product_id int NOT NULL, quantity int NOT NULL, state text NOT NULL);`;

// 재고와 포인트는 같은 모양이다. 줄이기와 돌려주기를 주문 번호로 한 번씩만 한다.
export const mover = (book) => {
  const sql = named(book.codeOf('줄인 재고 돌려주기'));
  class Short extends Error {}
  return {
    take: async (db, id, quantity) => {
      try {
        return await inTransaction(db, async () => {
          const saved = await db.run(`INSERT INTO stock_move VALUES ($1, 7, $2, 'taken') ON CONFLICT (order_id) DO NOTHING`, [id, quantity]);
          if (saved.count === 0) {
            const before = await db.one('SELECT state, quantity FROM stock_move WHERE order_id = $1', [id]);
            return before.state === 'taken' && before.quantity === quantity ? 'done' : 'refused';
          }
          if ((await db.run('UPDATE stock SET quantity = quantity - $1 WHERE product_id = 7 AND quantity >= $1', [quantity])).count === 0) throw new Short();
          return 'done';
        });
      } catch (error) { if (error instanceof Short) return 'refused'; throw error; }
    },
    putBack: (db, id, quantity) => inTransaction(db, async () => {
      if ((await db.run(sql.savePutBack, [id, 7, quantity])).count === 1) return true;
      for (const row of await db.rows(sql.markPutBack, [id])) {
        if ((await db.run(sql.addStock, [row.product_id, row.quantity])).count !== 1) throw new Error('돌려줄 행이 없음');
      }
      return true;
    }),
  };
};

// calls: 단계 이름 -> { go: () => 'done' | 'refused' | 'unknown', undo: () => boolean }
export const sagaRunner = (book, db, calls, stop = () => {}) => {
  const sql = { ...named(book.codeOf('다음 단계를 시작하고 끝내기')), ...named(book.codeOf('거절되면 되돌리기로 정하기')) };
  const begin = (id, names) => inTransaction(db, async () => {
    await db.rows('INSERT INTO saga (order_id) VALUES ($1)', [id]);
    for (const [i, name] of names.entries()) await db.rows('INSERT INTO saga_step (order_id, position, name, no_return) VALUES ($1, $2, $3, $4)', [id, i + 1, name, name.startsWith('card')]);
  });
  const start = (id) => inTransaction(db, async () => {
    if ((await db.one(sql.lockSaga, [id])).mode !== 'forward') return null;
    const [step] = await db.rows(sql.startStep, [id, Object.keys(calls)]);
    if (!step) await db.rows(`UPDATE saga SET mode = 'finished' WHERE order_id = $1 AND NOT EXISTS (SELECT FROM saga_step s WHERE s.order_id = $1 AND s.state IN ('waiting', 'started'))`, [id]);
    return step ?? null;
  });
  const refuse = (id, position) => inTransaction(db, async () => {
    await db.rows(sql.lockSaga, [id]);
    if ((await db.run(sql.refuseStep, [id, position])).count === 0) return false;
    await db.rows(sql.goBack, [id]);
    return true;
  });
  const finish = (id, position) => inTransaction(db, async () => {
    await db.rows(sql.lockSaga, [id]);
    await db.rows(sql.finishStep, [id, position]);
    return true;
  });
  const record = { done: finish, refused: refuse, unknown: async () => false };
  // 앞으로 한 단계. 더 할 것이 없거나 결과를 모르거나 결제 뒤에 거절되면 false
  const forward = async (id) => {
    const step = await start(id);
    if (!step) return false;
    stop(`start:${step.name}`);
    const answer = await calls[step.name].go();
    stop(`go:${step.name}`);
    return record[answer](id, step.position);
  };
  const back = async (id) => {
    const [step] = await db.rows(sql.nextUndo, [id]);
    if (!step) { await db.rows(`UPDATE saga SET mode = 'undone' WHERE order_id = $1 AND mode = 'back'`, [id]); return false; }
    const undone = await calls[step.name].undo();
    stop(`undo:${step.name}`);
    if (undone) await db.rows(sql.finishUndo, [id, step.position]);
    return undone;
  };
  const modeOf = async (id) => (await db.one('SELECT mode FROM saga WHERE order_id = $1', [id])).mode;
  const resume = async (id) => {
    while (await forward(id));
    if (await modeOf(id) !== 'back') return modeOf(id);
    while (await back(id));
    return modeOf(id);
  };
  return { begin, resume };
};
