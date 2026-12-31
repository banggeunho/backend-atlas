// 본문에 실은 등록 코드. db는 주입받는다.
const INSERT_PROMOTION = `INSERT INTO promotion
  (id, product_id, period, discount_percent, code)
VALUES ($1, $2, $3, $4, $5)`;

const RULE = 'promotion_no_overlap';
const isOverlap = (e) =>
  e.code === '23P01' &&
  e.constraint === RULE;

export const register =
  async (db, row) => {
  try {
    await db.query(INSERT_PROMOTION, row);
    return { saved: true };
  } catch (e) {
    if (!isOverlap(e)) throw e;
    return { saved: false,
             why: 'overlap' };
  }
};
