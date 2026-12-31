// 지난날을 다시 계산하면 무엇이 달라지는지, 정정 행이 몇 번 더해지는지 본다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('batch/11-reprocess');
const RATES = book.codeOf('기간이 있는 수수료율 표');
const BY_DAY = book.codeOf('그날의 수수료율로 계산하기');
const COMPARE = book.codeOf('옛 결과와 견주기');
const CORRECT = book.codeOf('차이를 정정 행으로 더하기');
// 지금 값: 날짜가 아니라 마지막 요율을 읽는다. 틀린 코드: 배송비를 더한 금액에 수수료를 매긴다.
const BY_NOW = BY_DAY.replace('$1::date', `(CASE WHEN $1::date IS NULL THEN NULL ELSE '2026-12-28'::date END)`);
const WRONG = BY_DAY.replace('- o.amount * f.rate', '- (o.amount + o.shipping) * f.rate');
const db = await session('batch');
const dayOf = (n) => `2026-12-${String(n).padStart(2, '0')}`;
const span = (n) => [dayOf(n), `${dayOf(n)}T00:00:00+09:00`, `${dayOf(n + 1)}T00:00:00+09:00`];

const store = (sql, n, run) => db.rows(`INSERT INTO settlements (settle_date, seller_id, amount, run_no) SELECT $1::date, seller_id, amount, ${run} FROM (${sql.replace(';', '')}) q`, span(n));
const prepare = async () => {
  await db.rows(`DROP TABLE IF EXISTS fee_rates, orders, settlements, ledger; DROP EXTENSION IF EXISTS btree_gist`);
  await db.rows(RATES);
  await db.rows(`INSERT INTO fee_rates VALUES (1, 10, '[2026-12-01,2026-12-20)'), (1, 8, '[2026-12-20,)'), (2, 10, '[2026-12-01,)'), (3, 10, '[2026-12-01,)');
    CREATE TABLE orders AS SELECT s AS seller_id, 10000 AS amount, 3000 AS shipping, '2026-12-01T12:00:00+09:00'::timestamptz + d * interval '1 day' AS paid_at FROM generate_series(1, 3) s, generate_series(0, 27) d;
    CREATE TABLE settlements (run_no int, settle_date date, seller_id int, amount bigint, UNIQUE (run_no, settle_date, seller_id));
    CREATE TABLE ledger (settle_date date, seller_id int, run_no int, amount bigint, PRIMARY KEY (settle_date, seller_id, run_no))`);
  for (let n = 1; n <= 28; n += 1) await store(n >= 10 && n <= 12 ? WRONG : BY_DAY, n, 1);
};
const changedDays = async (sql, run) => {
  const days = [];
  for (let n = 1; n <= 28; n += 1) {
    await store(sql, n, run);
    if ((await db.rows(COMPARE, [dayOf(n), 1, run])).length > 0) days.push(n);
  }
  return { all: days.length, right: days.filter((n) => n < 10 || n > 12).length };
};
const book10 = (run) => db.run(CORRECT, [dayOf(10), run]);
const booked = async () => (await db.rows('SELECT seller_id, sum(amount)::int AS total FROM ledger GROUP BY 1 ORDER BY 1')).map((row) => row.total);

const scenes = {
  async inputs() {
    await prepare();
    return [await changedDays(BY_NOW, 2), await changedDays(BY_DAY, 3)];
  },
  async stores() {
    await db.rows(`DROP TABLE IF EXISTS sellers, periods, stamped, copies;
      CREATE TABLE sellers (rate int); CREATE TABLE periods (rate int, valid daterange);
      CREATE TABLE stamped (day int, rate int); CREATE TABLE copies (day int, rate int);
      INSERT INTO sellers VALUES (10); INSERT INTO periods VALUES (10, '[2026-12-01,)')`);
    for (let n = 1; n <= 28; n += 1) {
      if (n === 20) await db.rows(`UPDATE sellers SET rate = 8; UPDATE periods SET valid = '[2026-12-01,2026-12-20)'; INSERT INTO periods VALUES (8, '[2026-12-20,)')`);
      await db.rows(`INSERT INTO stamped SELECT ${n}, rate FROM sellers; INSERT INTO copies SELECT ${n}, rate FROM sellers`);
    }
    const read = async (n) => [
      await db.one('SELECT rate FROM sellers'), await db.one('SELECT rate FROM periods WHERE valid @> $1::date', [dayOf(n)]),
      await db.one('SELECT rate FROM stamped WHERE day = $1', [n]), await db.one('SELECT rate FROM copies WHERE day = $1', [n]),
    ].map((row) => `${row.rate}%`);
    const before = await read(5);
    await db.rows(`UPDATE periods SET valid = '[2026-12-01,2026-12-10)' WHERE rate = 10; INSERT INTO periods VALUES (9, '[2026-12-10,2026-12-20)')`);
    const later = await read(15);
    return before.map((cell, i) => [cell, later[i]]);
  },
  async corrections() {
    await prepare();
    const first = await book10(1);
    const paid = await booked();
    await store(BY_DAY, 10, 2);
    await db.rows('DELETE FROM settlements WHERE run_no = 2 AND seller_id = 3');
    const fixed = await book10(2);
    const again = await book10(2);
    await db.rows('INSERT INTO settlements SELECT 3, settle_date, seller_id, amount FROM settlements WHERE run_no = 2');
    const newRun = await book10(3);
    const kept = await booked();
    await db.rows(`INSERT INTO settlements VALUES (4, '2026-12-10', 1, 9000), (4, '2026-12-10', 2, 9000), (4, '2026-12-10', 3, 0)`);
    const zero = await book10(4);
    return { kept, counts: [first, fixed, again, newRun, zero].map((result) => result.count ?? result.message), paid, total: await booked() };
  },
  async overlap() {
    await prepare();
    const { code } = await db.run(`INSERT INTO fee_rates VALUES (1, 9, '[2026-12-15,2026-12-25)')`);
    const { rows } = await db.run(`SELECT count(*)::int AS n FROM fee_rates WHERE seller_id = 1 AND valid @> '2026-11-30'::date`);
    return { code, gap: rows[0].n };
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
