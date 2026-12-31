// 같은 주문 표에서 어제 매출을 네 가지로 낸다. 어느 것도 오류가 나지 않는다.
import { openDuck } from '../dw-common/duck.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/00-overview');
const n = (value) => Number(value).toLocaleString('en-US');

// 12월 9일부터 11일까지 하루 240건. 때는 UTC로 적는다. 네 건 가운데 하나는 상품이 둘이다
const SOURCE = `CREATE SCHEMA shop; CREATE MACRO kst_date(moment, zone) AS CAST(moment + INTERVAL 9 HOUR AS DATE);
  CREATE TABLE shop.orders AS SELECT i::INT AS order_id, TIMESTAMP '2026-12-08 15:00' + to_minutes((i * 6)::INT) AS ordered_at, 10000 + i * 37 % 500 * 50 AS amount, i % 17 = 3 AS is_canceled FROM range(720) t(i);
  CREATE TABLE shop.items AS SELECT order_id, k::INT AS item_no FROM shop.orders, range(2) t(k) WHERE k = 0 OR order_id % 4 = 0`;
const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error(`원고에 없는 조각: ${from}`);
  return text.replace(from, to);
};
export const T1 = async () => {
  const RIGHT = swap(book.codeOf('어제 매출'), "DATE(ordered_at, 'Asia/Seoul')", "kst_date(ordered_at, 'Asia/Seoul')");
  const ways = [
    ['약속한 매출', '한국 날짜, 취소를 뺌', RIGHT],
    ['취소를 빼지 않음', '무엇을 셀지', swap(RIGHT, 'NOT is_canceled', 'TRUE')],
    ['날짜를 UTC로 자름', '어디까지가 어제인지', swap(RIGHT, "kst_date(ordered_at, 'Asia/Seoul')", 'CAST(ordered_at AS DATE)')],
    ['상품 표를 붙이고 더함', '한 줄이 무엇인지', swap(RIGHT, 'FROM shop.orders', 'FROM shop.orders JOIN shop.items USING (order_id)')],
  ];
  const duck = await openDuck();
  try {
    await duck.run(SOURCE);
    const rows = [];
    for (const [label, why, sql] of ways) {
      const got = await duck.one(sql);
      rows.push([label, why, n(got.orders), n(got.sales)]);
    }
    return rows;
  } finally { duck.close(); }
};
