// 컨테이너 안에서 장면 하나를 돌리고 결과를 적는다. A(5433)는 따라오고 B(5434)는 적용을 멈춰 뒤처진다.
import { report, session, waitUntil } from '../tx-common/session.mjs';

const primary = await session('primary');
const a = await session('a', { port: 5433 });
const b = await session('b', { port: 5434 });
const reached = (db, lsn) => waitUntil(async () => (await db.one('SELECT pg_last_wal_replay_lsn() >= $1::pg_lsn AS ok', [lsn])).ok, '레플리카의 적용');
const written = async () => (await primary.one('SELECT pg_current_wal_flush_lsn()::text AS lsn')).lsn;

await primary.rows(`DROP TABLE IF EXISTS orders, post; CREATE TABLE orders (id int PRIMARY KEY, state text); CREATE TABLE post (kind text); INSERT INTO orders VALUES (4127, '결제 대기')`);
const before = await written();
await Promise.all([reached(a, before), reached(b, before)]);
await b.rows('SELECT pg_wal_replay_pause()');
await waitUntil(async () => (await b.one('SELECT pg_get_wal_replay_pause_state() AS state')).state === 'paused', '적용 멈춤');
await primary.rows(`UPDATE orders SET state = '결제 완료'`);
await primary.rows(`INSERT INTO post VALUES ('질문')`);
await primary.rows(`INSERT INTO post VALUES ('답글')`);
const lsn = await written();
await reached(a, lsn);

const state = async (db) => (await db.one('SELECT state FROM orders')).state;
const has = async (db, kind) => (await db.rows('SELECT 1 FROM post WHERE kind = $1', [kind])).length > 0;
const afterWait = async (db) => {
  const { status } = await db.one(`WAIT FOR LSN '${lsn}' WITH (TIMEOUT '200ms', NO_THROW)`);
  return state(status === 'success' ? db : primary);
};

const scenes = {
  async reads() {
    return [
      [await state(a), await state(b), await state(a)],
      [await state(a), await state(a), await state(b)],
      [await afterWait(a), await afterWait(b), await afterWait(a)],
      [await state(primary), await state(primary), await state(primary)],
    ];
  },
  // 방법마다 첫 읽기와 다음 읽기가 가는 곳. 가장 나쁜 차례를 고른다.
  async promises() {
    const ways = [[a, b], [b, b], [primary, primary]];
    const checks = {
      own: async ([, last]) => (await state(last)) === '결제 완료',
      back: async ([first, last]) => !((await state(first)) === '결제 완료' && (await state(last)) === '결제 대기'),
      cause: async ([first, last]) => !((await has(first, '답글')) && !(await has(last, '질문'))),
      single: async ([, last]) => (await state(last)) === '결제 완료',
    };
    const rows = [];
    for (const check of Object.values(checks)) {
      const cells = [];
      for (const way of ways) cells.push(await check(way));
      rows.push(cells);
    }
    return rows;
  },
};
const result = await scenes[process.argv[2]]();
await b.rows('SELECT pg_wal_replay_resume()');
report(result);
process.exit(0);
