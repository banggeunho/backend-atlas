// 전의 표와 다시 만든 표의 차이를 찾는 방법을 견주고, 규칙을 바꾼 표의 차이를 까닭으로 나눈다.
import { openDuck } from '../dw-common/duck.mjs';
import { openChapter } from '../kafka-common/manuscript.mjs';

const book = openChapter('warehouse/14-rebuild');
const BOTH = book.codeOf('겹친 줄까지 양쪽으로 빼기');
const WHY = book.codeOf('달라진 만큼을 까닭으로 나누기');
const n = (value) => Number(value).toLocaleString('en-US');
const withDuck = async (setup, work) => {
  const duck = await openDuck();
  try {
    await duck.run(setup);
    return await work(duck);
  } finally { duck.close(); }
};

const DAILY = `CREATE SCHEMA shop; CREATE TABLE shop.daily AS SELECT DATE '2026-12-01' + d::INT AS sale_date, s::INT AS seller_id, 10000 + (s % 5) * 100 AS amount FROM range(10) a(d), range(100) b(s);
  CREATE TABLE shop.daily_new AS SELECT * FROM shop.daily`;
const DAY = "sale_date = DATE '2026-12-03'";
const FAULTS = [
  ['한 줄이 빠지고 엉뚱한 줄이 생김', `UPDATE shop.daily_new SET seller_id = 900 WHERE ${DAY} AND seller_id = 7`],
  ['두 판매자의 금액이 뒤바뀜', `UPDATE shop.daily_new SET amount = CASE seller_id WHEN 1 THEN 10200 ELSE 10100 END WHERE ${DAY} AND seller_id IN (1, 2)`],
  ['새 표에만 한 줄이 더 있음', `INSERT INTO shop.daily_new VALUES (DATE '2026-12-03', 901, 5000)`],
  ['같은 줄이 두 번 들어감', `INSERT INTO shop.daily_new SELECT * FROM shop.daily WHERE ${DAY} AND seller_id = 7`],
];
export const T1 = async () => {
  const rows = [];
  for (const [label, fault] of FAULTS) {
    rows.push(await withDuck(`${DAILY}; ${fault}`, async (duck) => {
      const say = (found) => (found ? '찾음' : '못 찾음');
      const total = (table) => duck.one(`SELECT COUNT(*) AS n, SUM(amount) AS total FROM shop.${table}`);
      const [a, b] = [await total('daily'), await total('daily_new')];
      const minus = async (one, two) => (await duck.rows(`SELECT * FROM shop.${one} EXCEPT DISTINCT SELECT * FROM shop.${two}`)).length;
      const left = await minus('daily', 'daily_new');
      const right = await minus('daily_new', 'daily');
      return [label, say(Number(a.n) !== Number(b.n) || Number(a.total) !== Number(b.total)), say(left), say(left + right), say((await duck.rows(BOTH)).length)];
    }));
  }
  return rows;
};
export const sidesOf = (fault) => withDuck(`${DAILY}; ${fault}`, async (duck) => (await duck.rows(BOTH)).map((row) => [row.side, Number(row.seller_id), Number(row.n)]).sort());

// 새 규칙은 취소를 뺀다. 판매자 7의 주문 일부는 하루 앞날로 잘못 간다
const ORDERS = `CREATE SCHEMA shop; CREATE TABLE shop.orders AS
  SELECT DATE '2026-12-01' + d::INT AS sale_date, s::INT AS seller_id, i, 10000 + s * 10 + d * 100 AS amount, (d * 500 + s * 5 + i) % 40 = 0 AS is_canceled FROM range(10) a(d), range(100) b(s), range(5) c(i);
  CREATE TABLE shop.daily AS SELECT sale_date, seller_id, SUM(amount) AS amount FROM shop.orders GROUP BY ALL;
  CREATE TABLE shop.daily_new AS SELECT CASE WHEN seller_id = 7 AND i = 1 AND sale_date > DATE '2026-12-01' THEN sale_date - 1 ELSE sale_date END AS sale_date, seller_id, SUM(amount) AS amount FROM shop.orders WHERE NOT is_canceled GROUP BY ALL`;
export const T2 = () => withDuck(ORDERS, async (duck) => {
  const got = Object.fromEntries((await duck.rows(WHY)).map((row) => [row.why, row]));
  const { canceled } = await duck.one('SELECT SUM(amount) AS canceled FROM shop.orders WHERE is_canceled');
  const { gap } = await duck.one('SELECT (SELECT SUM(amount) FROM shop.daily) - (SELECT SUM(amount) FROM shop.daily_new) AS gap');
  if (Number(canceled) !== Number(gap)) throw new Error('합의 차이는 취소한 금액과 같아야 함');
  const rows = ['같음', '취소를 뺀 만큼', '까닭을 모름'].map((why) => [why, n(got[why].days), n(got[why].gap)]);
  return [...rows, ['모두', n(rows.reduce((sum, row) => sum + Number(row[1].replaceAll(',', '')), 0)), n(gap)]];
});
/** 고장 하나를 심은 뒤 까닭을 모르는 줄의 수 */
export const unknownAfter = (fault) => withDuck(`${DAILY}; CREATE TABLE shop.orders (sale_date DATE, seller_id INT, amount INT, is_canceled BOOLEAN); ${fault}`, async (duck) => Number((await duck.rows(WHY)).find((row) => row.why === '까닭을 모름')?.days ?? 0));
