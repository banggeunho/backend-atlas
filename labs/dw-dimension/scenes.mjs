// 판매자 등급이 바뀐 뒤에 지난달 매출을 등급별로 다시 뽑는다. 이력의 끝을 넣고 빼는 차이도 본다.
import { openDuck } from '../dw-common/duck.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/05-dimension');
const SHOP = `
  CREATE SCHEMA shop;
  CREATE TABLE shop.orders (order_id INT, seller_id INT, order_date DATE, amount INT);
  INSERT INTO shop.orders VALUES
    (1, 1, '2026-11-10', 300000), (2, 2, '2026-11-15', 500000), (3, 3, '2026-11-20', 200000),
    (4, 1, '2026-12-01', 400000), (5, 2, '2026-12-05', 100000);
  CREATE TABLE shop.sellers (seller_id INT, grade TEXT);
  INSERT INTO shop.sellers VALUES (1, '우수'), (2, '우수'), (3, '일반');
  CREATE TABLE shop.seller_history (seller_id INT, grade TEXT, valid_from DATE, valid_to DATE);
  INSERT INTO shop.seller_history VALUES
    (1, '일반', '2026-01-01', '2026-12-01'), (1, '우수', '2026-12-01', NULL),
    (2, '우수', '2026-01-01', NULL), (3, '일반', '2026-01-01', NULL);`;
const won = (value) => `${Number(value ?? 0).toLocaleString('en-US')}원`;

const withShop = async (work) => {
  const duck = await openDuck();
  try {
    await duck.run(SHOP);
    return await work(duck);
  } finally { duck.close(); }
};

export const T1 = () => withShop(async (duck) => {
  const november = "WHERE o.order_date >= '2026-11-01' AND o.order_date < '2026-12-01'";
  const of = async (label, join, month) => {
    const rows = await duck.rows(`SELECT grade, SUM(amount) AS n FROM shop.orders o ${join} ${month} GROUP BY grade`);
    const pick = (grade) => won(rows.find((row) => row.grade === grade)?.n);
    return [label, pick('우수'), pick('일반')];
  };
  const past = book.codeOf('주문한 날의 등급 붙이기').split('FROM shop.orders o\n')[1];
  const now = 'JOIN shop.sellers s USING (seller_id)';
  const before = 'JOIN (SELECT seller_id, CASE seller_id WHEN 1 THEN \'일반\' ELSE grade END AS grade FROM shop.sellers) s USING (seller_id)';
  return [
    await of('11월 말에 뽑음', before, november),
    await of('등급이 바뀐 뒤 다시 뽑음', now, november),
    await of('주문한 날의 등급으로 뽑음', past, november),
  ];
});

// 등급이 바뀐 12월 1일에 주문한 4번이 몇 번 나오는지 센다
export const T2 = () => withShop(async (duck) => {
  const sql = book.codeOf('주문한 날의 등급 붙이기');
  const end = 'o.order_date < h.valid_to';
  if (!sql.includes(end)) throw new Error('원고의 조건이 바뀜');
  const row = async (label, text, prepare) => {
    if (prepare) await duck.run(prepare);
    const got = await duck.rows(text);
    return [label, `${got.filter((one) => one.order_id === 4).length}번`, won(got.reduce((sum, one) => sum + one.amount, 0))];
  };
  return [
    await row('시작은 넣고 끝은 뺌', sql),
    await row('시작도 끝도 넣음', sql.replace(end, 'o.order_date <= h.valid_to')),
    await row('시작도 끝도 뺌', sql.replace('o.order_date >= h.valid_from', 'o.order_date > h.valid_from')),
    await row('이력이 겹쳐 있음', sql, "UPDATE shop.seller_history SET valid_to = '2026-12-10' WHERE seller_id = 1 AND grade = '일반'"),
  ];
});

export const broken = () => withShop(async (duck) => {
  const sql = book.codeOf('이력이 겹치거나 비었는지 묻기');
  const at = async (change) => { await duck.run(change); return (await duck.rows(sql)).map((row) => row.seller_id); };
  const fine = (await duck.rows(sql)).length;
  const overlap = await at("UPDATE shop.seller_history SET valid_to = '2026-12-10' WHERE seller_id = 1 AND grade = '일반'");
  const gap = await at("UPDATE shop.seller_history SET valid_to = '2026-11-20' WHERE seller_id = 1 AND grade = '일반'");
  const closed = await at("DELETE FROM shop.seller_history WHERE seller_id = 1 AND grade = '우수'");
  return { fine, overlap, gap, closed };
});
