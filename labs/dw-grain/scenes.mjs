// 주문 다섯 건에 상품과 결제를 붙이는 방법마다 매출과 주문 수를 센다.
import { openDuck } from '../dw-common/duck.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/04-grain');
const SHOP = `
  CREATE SCHEMA shop;
  CREATE TABLE shop.orders (order_id INT, amount INT);
  CREATE TABLE shop.items (order_id INT, product TEXT, qty INT);
  CREATE TABLE shop.payments (order_id INT, method TEXT, paid INT);
  INSERT INTO shop.orders VALUES (1, 30000), (2, 50000), (3, 20000), (4, 30000), (5, 40000);
  INSERT INTO shop.items VALUES (1, '셔츠', 1), (1, '양말', 1), (2, '바지', 1), (2, '벨트', 1), (3, '컵', 1), (3, '접시', 1), (3, '수저', 1), (4, '모자', 1), (5, '가방', 1);
  INSERT INTO shop.payments VALUES (1, '카드', 30000), (2, '카드', 45000), (2, '포인트', 5000), (3, '카드', 20000), (4, '카드', 30000);`;
const won = (value) => `${Number(value).toLocaleString('en-US')}원`;

const withShop = async (work) => {
  const duck = await openDuck();
  try {
    await duck.run(SHOP);
    return await work(duck);
  } finally { duck.close(); }
};
const BOTH = 'shop.orders o JOIN shop.items i USING (order_id) JOIN shop.payments p USING (order_id)';
const once = (join) => book.codeOf('붙이기 전에 주문마다 한 줄로').replace('LEFT JOIN pay', `${join} pay`);

export const T1 = () => withShop(async (duck) => {
  const sum = async (what, from) => won((await duck.one(`SELECT ${what} AS n FROM ${from}`)).n);
  const joined = async (join) => won((await duck.rows(once(join))).reduce((total, row) => total + row.amount, 0));
  return [
    ['주문만', await sum('SUM(amount)', 'shop.orders')],
    ['상품을 붙임', await sum('SUM(o.amount)', 'shop.orders o JOIN shop.items i USING (order_id)')],
    ['상품과 결제를 붙임', await sum('SUM(o.amount)', BOTH)],
    ['위에서 SUM(DISTINCT)', await sum('SUM(DISTINCT o.amount)', BOTH)],
    ['모아서 JOIN', await joined('JOIN')],
    ['모아서 LEFT JOIN', await joined('LEFT JOIN')],
  ];
});

export const T2 = () => withShop(async (duck) => {
  const row = async (label, from) => {
    const got = await duck.one(`SELECT COUNT(*) AS n, COUNT(DISTINCT o.order_id) AS orders, ROUND(AVG(o.amount)) AS avg FROM ${from}`);
    return [label, `${Number(got.n)}`, `${Number(got.orders)}`, won(got.avg)];
  };
  return [await row('주문만', 'shop.orders o'), await row('상품을 붙임', 'shop.orders o JOIN shop.items i USING (order_id)'), await row('상품과 결제를 붙임', BOTH)];
});

export const duplicated = () => withShop(async (duck) => {
  const sql = book.codeOf('한 줄이 하나뿐인지 묻기');
  return { orders: await duck.rows(sql), payments: await duck.rows(sql.replace('shop.orders', 'shop.payments')) };
});
