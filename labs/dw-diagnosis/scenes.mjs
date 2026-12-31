// 원본에서 보고서까지 다섯 표를 만들고 고장을 하나씩 심는다. 같은 하루를 표마다 센다.
import { openDuck } from '../dw-common/duck.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/15-diagnosis');
const duckOf = (sql) => sql.replaceAll('DATE(ordered_at', 'kst_date(ordered_at'); // DuckDB의 DATE는 시간대를 받지 않는다
const STEPS = duckOf(book.codeOf('같은 하루를 표마다 세기'));
const SHAPE = duckOf(book.codeOf('어느 날과 어느 판매자가 틀렸는지'));

// 12월 6일부터 10일까지, 판매자 열 명, 하루 20건씩. 때는 UTC로 적는다
const SOURCE = `CREATE SCHEMA app; CREATE SCHEMA raw; CREATE SCHEMA shop; CREATE SCHEMA report;
  CREATE MACRO kst_date(moment, zone) AS CAST(moment + INTERVAL 9 HOUR AS DATE);
  CREATE TABLE app.orders AS SELECT (d * 200 + s * 20 + i)::INT AS order_id, s::INT AS seller_id, TIMESTAMP '2026-12-05 15:00' + to_hours((d * 24 + i)::INT) AS ordered_at, 10000 + i * 100 + d * 500 AS amount, (d * 200 + s * 20 + i) % 19 = 0 AS is_canceled
    FROM range(5) a(d), range(10) b(s), range(20) c(i);
  CREATE TABLE shop.sellers AS SELECT s::INT AS seller_id, '일반' AS grade FROM range(10) a(s)`;
const GOOD = {
  raw: 'SELECT * FROM app.orders',
  stg: "SELECT order_id, seller_id, kst_date(ordered_at, 'Asia/Seoul') AS sale_date, amount FROM raw.orders WHERE NOT is_canceled",
  fct: 'SELECT o.*, s.grade FROM shop.stg_orders o JOIN shop.sellers s USING (seller_id)',
  daily: 'SELECT sale_date, seller_id, COUNT(*) AS orders, SUM(amount) AS amount FROM shop.fct_sales GROUP BY ALL',
  report: 'SELECT * FROM shop.daily_sales',
};
const FAULTS = [
  ['한 시간 치를 받지 못함', { raw: "SELECT * FROM app.orders WHERE ordered_at <> TIMESTAMP '2026-12-10 03:00'" }],
  ['취소를 빼지 않음', { stg: GOOD.stg.replace(' WHERE NOT is_canceled', '') }],
  ['날짜를 UTC로 자름', { stg: GOOD.stg.replace("kst_date(ordered_at, 'Asia/Seoul')", 'CAST(ordered_at AS DATE)') }],
  ['판매자 하나의 정보가 두 줄', { fct: "SELECT o.*, s.grade FROM shop.stg_orders o JOIN (SELECT * FROM shop.sellers UNION ALL SELECT 3, '우수') s USING (seller_id)" }],
  ['하루 매출이 정오에 만든 것', { daily: `SELECT sale_date, seller_id, COUNT(*) AS orders, SUM(amount) AS amount FROM shop.fct_sales WHERE order_id NOT IN (SELECT order_id FROM app.orders WHERE ordered_at >= TIMESTAMP '2026-12-10 03:00') GROUP BY ALL` }],
  ['보고서가 판매자 하나를 거름', { report: 'SELECT * FROM shop.daily_sales WHERE seller_id <> 4' }],
];
const build = async (fault) => {
  const duck = await openDuck();
  const sql = { ...GOOD, ...fault };
  await duck.run(SOURCE);
  await duck.run(`CREATE TABLE raw.orders AS ${sql.raw}; CREATE TABLE shop.stg_orders AS ${sql.stg}; CREATE TABLE shop.fct_sales AS ${sql.fct}; CREATE TABLE shop.daily_sales AS ${sql.daily}; CREATE TABLE report.daily AS ${sql.report}`);
  return duck;
};
const inspect = async (fault, sql) => {
  const duck = await build(fault);
  try { return await duck.rows(sql); } finally { duck.close(); }
};
const percent = (value, base) => {
  const gap = (value / base - 1) * 100;
  return gap === 0 ? '맞음' : `${gap > 0 ? '+' : '-'}${Math.abs(gap).toFixed(1)}%`;
};

export const T1 = async () => {
  const rows = [];
  for (const [label, fault] of FAULTS) {
    const steps = await inspect(fault, STEPS);
    const total = Object.fromEntries(steps.map((row) => [row.step, Number(row.total)]));
    rows.push([label, ...['2 받은 것', '3 정리', '4 붙임', '5 하루 합', '6 보고서'].map((step) => percent(total[step], total['1 서비스']))]);
  }
  return rows;
};
export const T2 = async () => {
  const rows = [];
  for (const [label, fault] of FAULTS) {
    const [got] = await inspect(fault, SHAPE);
    const [more, less] = [Number(got.more), Number(got.less)];
    rows.push([label, `${got.days}일`, `${got.sellers}명`, more && less ? '섞임' : more ? '모두 많음' : '모두 적음']);
  }
  return rows;
};
export const healthy = async () => [await inspect({}, STEPS), await inspect({}, SHAPE)];
