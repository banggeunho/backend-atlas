// 틀린 결과를 어느 검사가 잡는지, 공개하는 방법에 따라 화면이 무엇을 읽는지 본다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('batch/10-verify');
const READ = book.codeOf('공개된 결과만 읽기');
const PUBLISH = book.codeOf('공개할 실행 바꾸기');
const MISSING = book.codeOf('공개되지 않은 날 찾기');
const { problems } = await book.evaluate('공개해도 되는지 보기', {}, ['problems']);
const db = await session('batch');
const DAY = '2026-12-28';

const WEEK = { sellers: 10, amount: 990_000 };
const totals = (table, where = `status = 'paid'`) =>
  db.one(`SELECT count(DISTINCT seller_id)::int AS sellers, coalesce(sum(amount), 0)::int AS amount FROM ${table} WHERE ${where}`);
const inputs = {
  empty: { copy: 'WHERE false' },
  partial: { copy: 'WHERE id % 10 <> 0' },
  skipped: { settle: `status = 'paid' AND seller_id <> 3` },
  wrongRule: { settle: 'true', check: 'true' },
};

const place = async () => {
  await db.rows(`DROP TABLE IF EXISTS settlements, published;
    CREATE TABLE settlements (run_no int, settle_date date, seller_id int, amount int, UNIQUE (run_no, settle_date, seller_id));
    CREATE TABLE published (settle_date date PRIMARY KEY, run_no int NOT NULL)`);
  await write(7, 700);
  await db.rows(PUBLISH, [DAY, 7]);
};
const write = (run, amount, sellers = [1, 2, 3]) =>
  db.rows('INSERT INTO settlements SELECT $1, $2, s, $3 FROM unnest($4::int[]) s', [run, DAY, amount, sellers]);
const seen = async () => (await db.rows(READ, [DAY])).map((row) => row.amount).sort().join();
const NAMES = { '700,700,700': '앞의 결과', '800,800,800': '새 결과', '800': '일부만 보임', '1,1,1': '틀린 결과' };
const UNCONDITIONAL = PUBLISH.replace(/\nWHERE p\.run_no[^\n]*/, '');

// 같은 자리에 쓰기는 공개된 번호의 행을 지우고 다시 넣는 것으로 흉내 낸다.
const overwrite = async (amount, sellers) => { await db.rows('DELETE FROM settlements WHERE settle_date = $1', [DAY]); await write(7, amount, sellers); };
const methods = {
  inPlace: { half: () => overwrite(800, [1]), wrong: () => overwrite(1), late: async () => { await overwrite(800); await overwrite(700); } },
  always: { half: () => write(8, 800, [1]), wrong: () => write(8, 1), late: () => race(UNCONDITIONAL) },
  newer: { half: () => write(8, 800, [1]), wrong: () => write(8, 1), late: () => race(PUBLISH) },
};
const race = async (publish) => {
  await write(8, 800); await write(9, 800);
  await db.rows('DELETE FROM settlements WHERE run_no = 8'); await write(8, 700);
  await db.rows(publish, [DAY, 9]); await db.rows(publish, [DAY, 8]);
};

const swap = (bad, next) => db.rows('UPDATE published SET run_no = $1 WHERE settle_date = $2 AND run_no = $3 RETURNING 1', [next, DAY, bad]);

const scenes = {
  async checks() {
    const rows = [];
    for (const { copy = '', settle = `status = 'paid'`, check = `status = 'paid'` } of Object.values(inputs)) {
      await db.rows(`DROP TABLE IF EXISTS orders, copied;
        CREATE TABLE orders AS SELECT n AS id, n % 10 + 1 AS seller_id, 1000 AS amount, CASE WHEN n <= 20 THEN 'canceled' ELSE 'paid' END AS status FROM generate_series(1, 1000) n;
        CREATE TABLE copied AS SELECT * FROM orders ${copy}`);
      const result = await totals('copied', settle);
      const byCopy = problems(result, await totals('copied', check), WEEK);
      const bySource = problems(result, await totals('orders', check), WEEK);
      rows.push([bySource.includes('empty'), byCopy.includes('differs'), bySource.includes('differs'), bySource.includes('unusual')]);
    }
    return rows;
  },
  async publish() {
    const rows = [];
    for (const method of Object.values(methods)) {
      const cells = [];
      for (const act of [method.half, method.wrong, method.late]) {
        await place();
        await act();
        cells.push(NAMES[await seen()] ?? await seen());
      }
      if (cells[2] === '앞의 결과') cells[2] = '옛 결과로 돌아감';
      rows.push(cells);
    }
    return rows;
  },
  // 응답을 잃고 다시 공개하면 0줄이고, 공개된 번호는 자기 것이다.
  async retry() {
    await place();
    await write(8, 800);
    const first = (await db.rows(PUBLISH, [DAY, 8])).length;
    const again = (await db.rows(PUBLISH, [DAY, 8])).length;
    const { run_no: now } = await db.one('SELECT run_no FROM published');
    const { total } = await db.one('SELECT sum(amount)::int AS total FROM settlements WHERE settle_date = $1', [DAY]);
    return { first, again, now, oldReader: total, reader: await seen() };
  },
  // 9번이 틀려 7번의 결과로 돌아간 뒤 8번이 늦게 끝난다.
  async rollback() {
    const lateAfter = async (goBack) => {
      await place();
      await write(8, 1); await write(9, 1);
      await db.rows(PUBLISH, [DAY, 9]);
      await goBack();
      return (await db.rows(PUBLISH, [DAY, 8])).length;
    };
    const lowered = await lateAfter(() => db.rows('UPDATE published SET run_no = 7'));
    const copied = await lateAfter(async () => {
      await db.rows('INSERT INTO settlements SELECT 10, settle_date, seller_id, amount FROM settlements WHERE run_no = 7');
      await swap(9, 10);
    });
    const reader = await seen();
    // 이제 공개된 것은 10번이다. 9번을 되돌리려던 다른 담당자의 교체는 0줄이다.
    return { lowered, copied, reader, lost: (await swap(9, 11)).length };
  },
  async missing() {
    await place();
    await db.rows(`INSERT INTO published SELECT '2026-12-28'::date - n, 1 FROM unnest(ARRAY[1, 2, 4, 5, 9]) n`);
    return (await db.rows(`SELECT missing::text FROM (${MISSING.replace(';', '')}) m ORDER BY missing`, [DAY])).map((row) => row.missing);
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
