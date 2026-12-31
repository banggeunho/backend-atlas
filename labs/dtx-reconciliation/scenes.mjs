// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { inTransaction, named, openDatabases, Stopped, untilStopped } from '../dtx-common/databases.mjs';
import { report, session } from '../tx-common/session.mjs';

const book = openChapter('distributed-transactions/11-reconciliation');
const table = book.codeOf('찾은 차이를 적는 표');
const sql = { ...named(book.codeOf('두 목록 맞춰 보기')), ...named(book.codeOf('찾은 차이를 적기')), ...named(book.codeOf('정정하는 트랜잭션')) };

const open = async () => {
  const { order_db: db } = await openDatabases({
    order_db: `CREATE TABLE recorded (no text, kind text, amount int NOT NULL, at timestamptz NOT NULL, PRIMARY KEY (no, kind));
      CREATE TABLE adjustment (source text NOT NULL UNIQUE, no text NOT NULL, kind text NOT NULL, amount int NOT NULL, at timestamptz NOT NULL DEFAULT now());
      CREATE VIEW ours AS SELECT no, kind, sum(amount)::int AS amount, min(at) AS at FROM (SELECT no, kind, amount, at FROM recorded UNION ALL SELECT no, kind, amount, at FROM adjustment) r GROUP BY no, kind;
      CREATE TABLE theirs (line int GENERATED ALWAYS AS IDENTITY, no text, kind text NOT NULL, amount int NOT NULL, at timestamptz NOT NULL); ${table}`,
  });
  return db;
};
const now = Date.now();
const DAY = 86_400_000;
const late = new Date(now - 2 * DAY);

// 결제 1,000건. 100번은 저쪽에 없고 200번은 두 번 있다. 마지막 30건은 어젯밤 것이라 아직 오지 않았다.
const fill = async (db) => {
  await db.rows(`INSERT INTO recorded SELECT 'pay-' || n, 'charge', 45000, to_timestamp($1) - (CASE WHEN n > 970 THEN interval '9 hours' ELSE interval '3 days' END) FROM generate_series(1, 1000) n`, [now / 1000]);
  await db.rows(`INSERT INTO theirs (no, kind, amount, at) SELECT no, kind, amount, at FROM ours WHERE at < $1 AND no <> 'pay-100'`, [late]);
  await db.rows(`INSERT INTO theirs (no, kind, amount, at) SELECT no, kind, amount, at FROM ours WHERE no = 'pay-200'`);
};
const REAL = new Set(['pay-100', 'pay-200']);
const tally = (rows) => [rows.filter((row) => REAL.has(row.no)).length, rows.filter((row) => !REAL.has(row.no)).length];

const DIFF = ['pay-9', 'charge', 0, 45000];
const save = (db, row) => db.rows(sql.saveDifference, row);
const adjust = (db, source, { no, kind, amount }) => db.rows(sql.saveFix, [source, no, kind, amount]);
const fixers = {
  async list(db, stop) {
    const rows = await db.rows(`SELECT no, kind, theirs - ours AS amount FROM difference WHERE state = 'found'`);
    return async () => {
      for (const row of rows) { await adjust(db, crypto.randomUUID(), row); stop(); }
      await db.rows(`UPDATE difference SET state = 'fixed'`);
    };
  },
  async once(db, stop) {
    const found = await db.rows(`SELECT id, no, kind, theirs - ours AS amount FROM difference WHERE state = 'found'`);
    const one = ({ id, no, kind, amount }) => inTransaction(db, async () => {
      await db.rows(sql.lockDeal, [no]);
      const { gap } = await db.one(sql.readGap, [no, kind]);
      if (gap !== 0 && gap !== amount) return;
      const [row] = await db.rows(sql.takeDifference, [id, gap ? 'fixed' : 'gone']);
      if (!row || !gap) return;
      await adjust(db, `difference/${id}`, { ...row, amount: gap });
      stop();
    });
    return async () => { for (const row of found) await one(row); };
  },
};
const calm = () => {};
const crash = () => { throw new Stopped('fix'); };
const runs = {
  async single(db, fix) { await (await fix(db, calm))(); },
  // 목록을 뽑아 둔 작업이 두 번 돈다.
  async twice(db, fix) { const [a, b] = [await fix(db, calm), await fix(db, calm)]; await a(); await b(); },
  async together(db, fix) {
    const other = await session('other', { database: 'order_db' });
    const [a, b] = [await fix(db, calm), await fix(other, calm)];
    await Promise.all([a(), b()]);
    await other.end();
  },
  async crashed(db, fix) { await untilStopped(await fix(db, crash)); await (await fix(db, calm))(); },
};

const scenes = {
  async compare() {
    const db = await open();
    await fill(db);
    const { gap } = await db.one(`SELECT (SELECT sum(amount) FROM ours WHERE at < $1) - (SELECT sum(amount) FROM theirs WHERE at < $1) AS gap`, [late]);
    return { gap: Number(gap), all: tally(await db.rows(sql.compare, [new Date(now + DAY)])), old: tally(await db.rows(sql.compare, [late])) };
  },
  // 저쪽에만 있는 것과 금액이 다른 것도 한 건씩 나온다.
  async kinds() {
    const db = await open();
    await db.rows(`INSERT INTO recorded VALUES ('a', 'charge', 100, $1), ('a', 'refund', 30, $1), ('b', 'charge', 200, $1)`, [new Date(now - 3 * DAY)]);
    await db.rows(`INSERT INTO theirs (no, kind, amount, at) VALUES ('a', 'charge', 100, $1), ('a', 'refund', 50, $1), ('c', 'charge', 300, $1), (NULL, 'charge', 10, $1), (' ', 'charge', 10, $1), ('z', 'refund', 0, $1)`, [new Date(now - 3 * DAY)]);
    return (await db.rows(sql.compare, [late])).map((row) => [row.no, row.kind, row.ours, row.theirs].join(' ')).sort();
  },
  // 정정을 반영하고 다시 견주면 차이가 없다. 상대의 금액이 또 바뀌면 남은 만큼만 정정한다.
  async again() {
    const db = await open();
    const at = new Date(now - 3 * DAY);
    await db.rows(`INSERT INTO theirs (no, kind, amount, at) VALUES ('pay-9', 'charge', 45000, $1)`, [at]);
    const round = async () => {
      const rows = await db.rows(sql.compare, [late]);
      for (const { no, kind, ours, theirs } of rows) await save(db, [no, kind, ours, theirs]);
      await (await fixers.once(db, calm))();
      return rows.length;
    };
    const found = [await round(), await round()];
    await db.rows(`UPDATE theirs SET amount = 60000`);
    found.push(await round(), await round());
    return { found, total: (await db.one('SELECT sum(amount)::int AS total FROM adjustment')).total };
  },
  // 정정된 뒤에 뒤늦게 저장된 같은 차이와, 늦은 기록이 와서 사라진 차이는 더하지 않는다.
  async stale() {
    const results = [];
    for (const arrive of [false, true]) {
      const db = await open();
      await db.rows(`INSERT INTO theirs (no, kind, amount, at) VALUES ('pay-9', 'charge', 45000, $1)`, [late]);
      await save(db, DIFF);
      if (arrive) await db.rows(`INSERT INTO recorded VALUES ('pay-9', 'charge', 45000, $1)`, [late]);
      await (await fixers.once(db, calm))();
      await save(db, DIFF);
      await (await fixers.once(db, calm))();
      const states = (await db.rows('SELECT state FROM difference ORDER BY id')).map((row) => row.state);
      results.push([(await db.one(`SELECT amount FROM ours WHERE no = 'pay-9'`)).amount, states.join(' ')]);
      await db.end();
    }
    return results;
  },
  // 열린 차이는 거래마다 하나다. 까닭을 밝힌 차이는 금액이 바뀌어야 다시 열린다.
  async openOnce() {
    const db = await open();
    const states = [];
    const look = async () => states.push((await db.rows('SELECT ours, theirs, state FROM difference')).map((row) => `${row.ours} ${row.theirs} ${row.state}`).join(','));
    await save(db, DIFF);
    await save(db, ['pay-9', 'charge', 0, 60000]);
    await look();
    await db.rows(`UPDATE difference SET state = 'explained'`);
    await save(db, ['pay-9', 'charge', 0, 60000]);
    await look();
    await save(db, ['pay-9', 'charge', 0, 70000]);
    await look();
    return states;
  },
  async fix() {
    const rows = [];
    for (const run of Object.values(runs)) {
      const cells = [];
      for (const fix of Object.values(fixers)) {
        const db = await open();
        await db.rows(`INSERT INTO theirs (no, kind, amount, at) VALUES ('pay-9', 'charge', 45000, $1)`, [late]);
        await save(db, DIFF);
        await run(db, fix);
        cells.push((await db.one('SELECT sum(amount)::int AS total FROM adjustment')).total);
        await db.end();
      }
      rows.push(cells);
    }
    return rows;
  },
};
report(await scenes[process.argv[2]]());
process.exit(0);
