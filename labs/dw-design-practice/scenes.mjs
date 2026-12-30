// 판매자 정산을 원고의 SQL로 만들고, 실수를 하나씩 심어 지급액이 얼마나 달라지는지 본다.
import { openDuck } from '../dw-common/duck.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/16-design-practice');
const LINES = book.codeOf('확정과 환불을 한 줄씩 적기');
const MONTHLY = book.codeOf('달과 판매자로 더하기').replace('DATE_TRUNC(day, MONTH)', "CAST(date_trunc('month', day) AS DATE)"); // DuckDB는 인자의 차례가 다르다
const ADJUST = book.codeOf('마감한 달과 다시 계산한 값의 차이');

// 판매자 스무 명, 10월 20일부터 12월 20일까지 날마다 다섯 건. 때는 UTC로 적는다
const SOURCE = `CREATE SCHEMA app; CREATE SCHEMA shop;
  CREATE TABLE app.orders AS SELECT (s * 1000 + d * 5 + i)::INT AS order_id, s::INT AS seller_id, TIMESTAMP '2026-10-19 15:00' + to_hours((d * 24 + i * 5)::INT) AS confirmed_at, 3000 AS shipping,
    CASE WHEN (s + d * 5 + i) % 29 = 0 THEN DATE '2026-10-20' + d::INT + 12 END AS refunded_on FROM range(20) a(s), range(62) b(d), range(5) c(i);
  CREATE TABLE shop.items AS SELECT order_id, n::INT AS item_no, 10000 * (1 + order_id % 3) AS price, 1 AS quantity FROM app.orders, range(2) t(n) WHERE n = 0 OR order_id % 4 = 0;
  CREATE TABLE shop.fees AS SELECT s::INT AS seller_id, DATE '2026-01-01' AS valid_from, CASE WHEN s < 5 THEN DATE '2026-12-01' ELSE DATE '9999-12-31' END AS valid_to, 0.10::DECIMAL(4, 2) AS fee_rate FROM range(20) a(s)
    UNION ALL SELECT s::INT, DATE '2026-12-01', DATE '9999-12-31', 0.08 FROM range(5) a(s)`;
const KST = 'SELECT * EXCLUDE (confirmed_at), CAST(confirmed_at + INTERVAL 9 HOUR AS DATE) AS confirmed_on FROM app.orders';
const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error(`원고에 없는 조각: ${from}`);
  return text.replace(from, to);
};
const build = async ({ orders = KST, lines = LINES, monthly = MONTHLY, before = '' } = {}) => {
  const duck = await openDuck();
  await duck.run(SOURCE);
  if (before) await duck.run(before);
  await duck.run(`CREATE TABLE shop.orders AS ${orders}; CREATE OR REPLACE TABLE shop.settlement_lines AS ${lines}; CREATE OR REPLACE TABLE shop.monthly AS ${monthly}`);
  return duck;
};
const payouts = async (options) => {
  const duck = await build(options);
  try {
    return (await duck.rows('SELECT CAST(month AS VARCHAR) AS month, seller_id, payout FROM shop.monthly')).map((row) => [`${row.month.slice(0, 7)}:${row.seller_id}`, Number(row.payout)]);
  } finally { duck.close(); }
};
const sum = (rows, month) => rows.filter(([key]) => key.startsWith(month)).reduce((total, [, value]) => total + value, 0);
const gap = (value) => (value === 0 ? '그대로' : `${value > 0 ? '+' : '-'}${Math.abs(value).toLocaleString('en-US')}`);

const MISTAKES = [
  ['상품을 그대로 붙임', { lines: swap(swap(LINES, 'SUM(price * quantity) AS goods', 'price * quantity AS goods'), 'GROUP BY order_id', '') }],
  ['지금의 수수료를 씀', { lines: swap(swap(LINES, 'o.confirmed_on >= f.valid_from', 'TRUE'), 'o.confirmed_on < f.valid_to', "f.valid_to = '9999-12-31'") }],
  ['날짜를 UTC로 자름', { orders: KST.replace(' + INTERVAL 9 HOUR', '') }],
  ['환불을 확정한 달에서 뺌', { lines: swap(LINES, 'refunded_on, -1', 'confirmed_on, -1') }],
  ['환불의 수수료를 돌려주지 않음', { lines: swap(LINES, 'e.sign * ROUND', 'GREATEST(e.sign, 0) * ROUND') }],
  ['수수료율의 평균을 곱함', { monthly: "SELECT CAST(date_trunc('month', day) AS DATE) AS month, seller_id, SUM(gross) - ANY_VALUE(rate) * SUM(gross - SIGN(gross) * 3000) AS payout FROM shop.settlement_lines JOIN (SELECT seller_id, AVG(fee_rate) AS rate FROM shop.fees GROUP BY ALL) USING (seller_id) GROUP BY ALL" }],
];
export const T1 = async () => {
  const right = await payouts();
  const answer = Object.fromEntries(right);
  const rows = [];
  for (const [label, options] of MISTAKES) {
    const got = await payouts(options);
    const wrong = new Set(got.filter(([key, value]) => /^2026-1[12]/.test(key) && value !== answer[key]).map(([key]) => key.split(':')[1]));
    rows.push([label, ...['2026-11', '2026-12'].map((month) => gap(sum(got, month) - sum(right, month))), `${wrong.size}명`]);
  }
  return rows;
};

const EVENTS = [
  ['작업을 한 번 더 돌림', ''],
  ['판매자 7의 수수료가 12월 11일부터 내림', "UPDATE shop.fees SET valid_to = DATE '2026-12-11' WHERE seller_id = 7; INSERT INTO shop.fees VALUES (7, DATE '2026-12-11', DATE '9999-12-31', 0.08)"],
  ['11월 주문을 12월 15일에 환불함', "UPDATE app.orders SET refunded_on = DATE '2026-12-15' WHERE order_id = 7100"],
  ['11월 28일의 확정이 12월 7일에 옴', "INSERT INTO app.orders VALUES (90001, 7, TIMESTAMP '2026-11-28 03:00', 3000, NULL); INSERT INTO shop.items VALUES (90001, 0, 20000, 1)"],
];
export const T2 = async () => {
  const right = await payouts();
  const rows = [];
  for (const [label, before] of EVENTS) {
    const got = await payouts({ before });
    rows.push([label, ...['2026-11', '2026-12'].map((month) => gap(sum(got, month) - sum(right, month)))]);
  }
  return rows;
};

/** 11월을 마감한 뒤 늦은 확정이 왔을 때 원고의 쿼리가 내는 조정 */
export const adjustments = async (before, paid = []) => {
  const closed = await payouts();
  const duck = await build({ before });
  try {
    const values = closed.filter(([key]) => key.startsWith('2026-11')).map(([key, value]) => `(DATE '2026-11-01', ${key.split(':')[1]}, ${value})`);
    await duck.run(`CREATE TABLE shop.closed AS SELECT * FROM (VALUES ${values.join(', ')}) t(month, seller_id, payout)`);
    await duck.run('CREATE TABLE shop.adjustments (month DATE, seller_id INT, amount INT)');
    for (const [seller, amount] of paid) await duck.run(`INSERT INTO shop.adjustments VALUES (DATE '2026-11-01', ${seller}, ${amount})`);
    return (await duck.rows(ADJUST)).map((row) => [Number(row.seller_id), Number(row.adjust)]);
  } finally { duck.close(); }
};
export const lateEvent = EVENTS[3][1];
export const duplicates = async () => {
  const duck = await build();
  try { return (await duck.rows('SELECT order_id, kind FROM shop.settlement_lines GROUP BY ALL HAVING COUNT(*) > 1')).length; } finally { duck.close(); }
};
/** 지금의 수수료를 끝난 날이 빈 줄로 적어도 정산 줄의 수가 같은지 */
export const linesWithOpenEnd = async (before) => {
  const duck = await build({ before });
  try { return (await duck.rows('SELECT order_id FROM shop.settlement_lines')).length; } finally { duck.close(); }
};
