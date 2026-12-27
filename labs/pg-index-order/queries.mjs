const LIST = 'SELECT id, created_at, status, total_amount FROM orders';
const NEWEST = 'ORDER BY created_at DESC, id DESC';
const OPEN = `status <> 'cancelled'`;

export const list = (seller, offset = 0) => `${LIST} WHERE seller_id = ${seller} AND ${OPEN} ${NEWEST} LIMIT 20 OFFSET ${offset}`;
export const everyone = `${LIST} WHERE ${OPEN} ${NEWEST} LIMIT 20`;
export const after = (seller, { at, id }) =>
  `${LIST} WHERE seller_id = ${seller} AND ${OPEN} AND (created_at, id) < ('${at}', ${id}) ${NEWEST} LIMIT 20`;
export const afterWithOr = (seller, { at, id }) =>
  `${LIST} WHERE seller_id = ${seller} AND ${OPEN} AND (created_at < '${at}' OR (created_at = '${at}' AND id < ${id})) ${NEWEST} LIMIT 20`;
export const afterWithBound = (seller, last) => afterWithOr(seller, last).replace('AND (created_at <', `AND created_at <= '${last.at}' AND (created_at <`);
export const pending = (seller) => `${LIST} WHERE seller_id = ${seller} AND status = 'pending' ${NEWEST} LIMIT 20`;
export const mixed = (seller) => `${LIST} WHERE seller_id = ${seller} AND ${OPEN} ORDER BY created_at DESC, id LIMIT 20`;
export const month = (seller) =>
  `SELECT sum(total_amount) FROM orders WHERE seller_id = ${seller} AND created_at >= '2026-11-01' AND created_at < '2026-12-01'`;
export const oneHour = `SELECT id FROM orders WHERE created_at >= '2026-12-01 10:00' AND created_at < '2026-12-01 11:00'`;
// 스무 건씩 나눈 화면의 경계에서 시각이 같은 두 주문이 갈라진 곳의 수
export const splitTies = (seller) => `SELECT count(*) FROM (
  SELECT created_at, lead(created_at) OVER w AS next, row_number() OVER w AS n FROM orders
   WHERE seller_id = ${seller} AND ${OPEN} WINDOW w AS (${NEWEST})) AS o
  WHERE n % 20 = 0 AND created_at = next`;
