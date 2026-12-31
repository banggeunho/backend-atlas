// 하루가 한 구간인 파일을 조건마다 읽어 구간 수를 재고, 늦게 들어온 주문을 두 날짜로 센다.
import { openDuck } from '../dw-common/duck.mjs';
import { ordersSql, readOf } from '../dw-common/shop.mjs';

const DAYS = 365;
const PER_DAY = 2048; // DuckDB가 한 구간에 담는 가장 작은 줄 수. 하루가 정확히 한 구간이 된다
const WEEK = [
  ['날짜를 그대로 비교', "order_date >= DATE '2026-12-01' AND order_date < DATE '2026-12-08'"],
  ['날짜를 글자로 바꿔 비교', "CAST(order_date AS VARCHAR) BETWEEN '2026-12-01' AND '2026-12-07'"],
  ['월과 일을 떼어 비교', 'month(order_date) = 12 AND day(order_date) <= 7'],
  ['또는으로 다른 조건을 붙임', "(order_date >= DATE '2026-12-01' AND order_date < DATE '2026-12-08') OR amount < 0"],
  ['시작일을 다른 표에서 꺼냄', "order_date >= (SELECT start FROM setting) AND order_date < DATE '2026-12-08'"],
];

export const T1 = async () => {
  const duck = await openDuck();
  try {
    const file = `'${duck.dir}/orders.parquet'`;
    await duck.run(`COPY (${ordersSql({ rows: DAYS * PER_DAY, days: DAYS })}) TO ${file} (FORMAT parquet, ROW_GROUP_SIZE ${PER_DAY})`);
    await duck.run("CREATE TABLE setting AS SELECT DATE '2026-12-01' AS start");
    const rows = [];
    for (const [label, where] of WEEK) {
      const { total } = await duck.one(`SELECT sum(amount)::BIGINT AS total FROM ${file} WHERE ${where}`);
      const { files, groups } = await readOf(duck, `SELECT sum(amount) FROM ${file} WHERE ${where}`);
      if (files !== 1) throw new Error('파일을 하나만 읽어야 함');
      // 다른 표에서 꺼내는 조건은 그 표의 구간 하나가 함께 세어진다
      rows.push({ label, total, days: groups - (where.includes('setting') ? 1 : 0) });
    }
    if (new Set(rows.map((row) => row.total)).size !== 1) throw new Error('모든 쿼리의 답이 같아야 함');
    return rows.map(({ label, days }) => [label, `${days}일 치`]);
  } finally { duck.close(); }
};

// 12월 1일의 주문 1,000건. 대부분은 그날 들어왔고 일부는 늦었다
export const T2 = async () => {
  const duck = await openDuck();
  try {
    await duck.run(`CREATE TABLE orders AS SELECT i AS id, DATE '2026-12-01' AS order_date,
      DATE '2026-12-01' + CASE WHEN i < 930 THEN 0 WHEN i < 980 THEN 1 WHEN i < 996 THEN 3 ELSE 12 END AS loaded_date FROM range(1000) t(i)`);
    await duck.run(`INSERT INTO orders SELECT 1000 + i, DATE '2026-11-30', DATE '2026-12-01' FROM range(40) t(i)`);
    const count = async (where) => Number((await duck.one(`SELECT count(*) AS n FROM orders WHERE ${where}`)).n);
    const day = "order_date = DATE '2026-12-01'";
    const within = (days) => `${day} AND loaded_date BETWEEN DATE '2026-12-01' AND DATE '2026-12-01' + ${days}`;
    return [
      ['들어온 날 = 12월 1일', `${await count("loaded_date = DATE '2026-12-01'")}건`],
      ['주문한 날 = 12월 1일, 들어온 날 하루', `${await count(within(0))}건`],
      ['주문한 날 = 12월 1일, 들어온 날 나흘', `${await count(within(3))}건`],
      ['주문한 날 = 12월 1일', `${await count(day)}건`],
    ];
  } finally { duck.close(); }
};
