// 더해도 되는 값과 다시 세야 하는 값을 견준다.
import { openDuck } from '../dw-common/duck.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/06-metrics');
const n = (value) => Number(value).toLocaleString('en-US');
const withDuck = async (setup, work) => {
  const duck = await openDuck();
  try {
    await duck.run(setup);
    return await work(duck);
  } finally { duck.close(); }
};

// 이레 동안 날마다 1,000명. 그 가운데 600명은 날마다 오고 400명은 그날만 온다
const VISITS = `CREATE SCHEMA shop; CREATE TABLE shop.visits AS
  SELECT DATE '2026-12-01' + d::INT AS day, CASE WHEN p < 600 THEN p ELSE 10000 + d * 1000 + p END AS visitor_id, 1 + p % 3 AS views
  FROM range(7) a(d), range(1000) b(p)`;
export const T1 = () => withDuck(VISITS, async (duck) => {
  const both = async (label, what) => {
    const { daily } = await duck.one(`SELECT SUM(x) AS daily FROM (SELECT ${what} AS x FROM shop.visits GROUP BY day)`);
    const { week } = await duck.one(`SELECT ${what} AS week FROM shop.visits`);
    return [label, n(daily), n(week), Number(daily) === Number(week) ? '됨' : '안 됨'];
  };
  return [await both('본 화면 수', 'SUM(views)'), await both('방문자 수', 'COUNT(DISTINCT visitor_id)'), await both('한 사람이 하루에 본 화면의 최댓값', 'MAX(views)')];
});

const SELLERS = `CREATE SCHEMA shop; CREATE TABLE shop.daily (seller_id INT, visits INT, orders INT);
  INSERT INTO shop.daily VALUES (1, 10000, 100), (2, 5000, 100), (3, 10, 5)`;
export const T2 = () => withDuck(SELLERS, async (duck) => {
  const pct = (value) => `${(Number(value) * 100).toFixed(1)}%`;
  const rows = (await duck.rows('SELECT seller_id, visits, orders, orders / visits AS rate FROM shop.daily ORDER BY seller_id')).map((row) => [`판매자 ${row.seller_id}`, n(row.visits), n(row.orders), pct(row.rate)]);
  const { avg } = await duck.one('SELECT AVG(orders / visits) AS avg FROM shop.daily');
  const total = await duck.one(book.codeOf('나누기는 마지막에'));
  return [...rows, ['비율 셋의 평균', '', '', pct(avg)], ['모두 더한 뒤 나눔', n(total.visits), n(total.orders), pct(total.rate)]];
});
