// 열쇠로 일을 나눌 때 가장 바쁜 일꾼을 계산하고, 고친 SQL이 같은 답을 내는지 DuckDB로 확인한다.
import { openDuck } from '../dw-common/duck.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/07-skew');
const RATE = 1_000_000; // 일꾼 하나가 1초에 처리하는 줄. 정한 값이다
const GUEST = 0;
// MurmurHash3의 마무리 단계. 이어진 번호도 고르게 흩어진다
const hash = (key) => {
  let h = key;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};
const load = () => book.evaluate('같은 열쇠는 같은 일꾼에게', { hash }, ['busiest']);
const members = (each) => Array.from({ length: 100_000 }, (_, i) => ({ key: i + 1, rows: each }));
const even = members(1000);
const skewed = [{ key: GUEST, rows: 30_000_000 }, ...members(700)];
const seconds = (rows) => `${(rows / RATE).toFixed(1)}초`;

export const T1 = async () => {
  const { busiest } = await load();
  return [10, 100, 1000].map((workers) => {
    const top = busiest(skewed, workers);
    return [`${workers}명`, seconds(busiest(even, workers)), seconds(top), `${((1 - 100_000_000 / (top * workers)) * 100).toFixed(1)}%`];
  });
};

export const T2 = async () => {
  const { busiest } = await load();
  const workers = 100;
  const guest = skewed[0].rows;
  const rest = skewed.slice(1);
  const row = (label, groups) => [label, seconds(busiest(groups, workers))];
  return [
    row('그대로', skewed),
    // 손님마다 먼저 모으면 읽는 일꾼 하나가 손님 하나에 한 줄만 보낸다
    row('손님마다 먼저 모음', skewed.map(({ key, rows }) => ({ key, rows: Math.min(rows, workers) }))),
    row('비회원은 따로 셈', rest),
    // 비회원을 100조각으로 나눠 서로 다른 열쇠를 준다
    row('비회원을 100조각으로', [...rest, ...Array.from({ length: 100 }, (_, i) => ({ key: 200_000 + i, rows: guest / 100 }))]),
  ];
};

export const answers = async () => {
  const duck = await openDuck();
  try {
    await duck.run(`CREATE SCHEMA shop;
      CREATE TABLE shop.orders AS SELECT i AS order_id, CASE WHEN i % 10 < 3 THEN ${GUEST} ELSE 1 + i % 500 END AS customer_id, 1000 + i % 7 AS amount FROM range(20000) t(i);
      CREATE TABLE shop.customers AS SELECT i + 1 AS customer_id, CASE WHEN i % 3 = 0 THEN 'gold' ELSE 'basic' END AS grade FROM range(500) t(i);
      -- 번호가 빈 주문과 손님 표에서 지워진 회원의 주문
      INSERT INTO shop.orders VALUES (20000, NULL, 3000), (20001, 9999, 5000)`);
    const plain = `SELECT COALESCE(c.grade, 'guest') AS grade, SUM(o.amount) AS amount FROM shop.orders o LEFT JOIN shop.customers c USING (customer_id) GROUP BY 1`;
    const sorted = async (sql) => (await duck.rows(`SELECT grade, amount::BIGINT AS amount FROM (${sql}) ORDER BY grade`)).map((row) => [row.grade, Number(row.amount)]);
    return { plain: await sorted(plain), split: await sorted(book.codeOf('비회원은 따로 세어 합치기')), early: await sorted(book.codeOf('손님마다 먼저 모으고 붙이기')) };
  } finally { duck.close(); }
};
