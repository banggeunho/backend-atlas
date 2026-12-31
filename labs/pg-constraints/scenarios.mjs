// 원고에 실은 상황을 연결 둘로 그대로 재현한다. 순서를 정해 주므로 결과가 늘 같다.
import { waitFor } from '../pg-common/pg.mjs';

export const FIRST = `'[2026-05-01 00:00+09, 2026-05-08 00:00+09)'`;
export const SECOND = `'[2026-05-05 00:00+09, 2026-05-12 00:00+09)'`;
export const NEXT = `'[2026-05-08 00:00+09, 2026-05-15 00:00+09)'`;

let id = 1000;
export const insert = (period, product = 7, percent = 10, table = 'promotion') =>
  `INSERT INTO ${table} VALUES (${++id}, ${product}, ${period}, ${percent}, 'SALE-MAY-${id}')`;

export const count = (period, product = 7) =>
  `SELECT count(*) FROM promotion WHERE product_id = ${product} AND period && ${period}::tstzrange`;

export const saved = async (watch, product = 7) => {
  const [[rows, pairs]] = await watch.query(`
    SELECT (SELECT count(*) FROM promotion WHERE product_id = ${product} AND id > 1000),
           (SELECT count(*) FROM promotion a JOIN promotion b ON a.id < b.id AND a.product_id = b.product_id
              AND a.period && b.period WHERE a.product_id = ${product})`);
  return { rows: Number(rows), pairs: Number(pairs) };
};

export const reset = (watch) => watch.query('DELETE FROM promotion WHERE id > 1000');

// pg_stat_activity에서 기다리는 모습을 직접 확인한 뒤에만 돌려준다.
export const waitingState = (watch, session) => waitFor(async () => {
  const [row] = await watch.query(`
    SELECT state, wait_event_type, wait_event, pg_blocking_pids(pid)
      FROM pg_stat_activity WHERE pid = ${session.pid} AND wait_event_type = 'Lock'`);
  return row && { state: row[0], type: row[1], event: row[2], blockers: row[3] };
}, '락을 기다리는 상태');

// 둘 다 센 뒤에 A가 저장하고 커밋하고, 이어서 B가 저장한다. codes는 A와 B의 [INSERT, COMMIT]이다.
export const checkThenInsert = async ({ a, b, watch }, begin = 'BEGIN') => {
  await a.query(begin);
  await b.query(begin);
  const seen = [await a.value(count(FIRST)), await b.value(count(SECOND))].map(Number);
  const save = async (session, period) => [(await session.run(insert(period))).code, (await session.run('COMMIT')).code];
  const codes = [await save(a, FIRST), await save(b, SECOND)];
  return { seen, codes, ...(await saved(watch)) };
};

// 둘 다 커밋하기 전에 저장한다. 앞의 저장이 뒤의 저장을 막지 않을 때만 쓴다.
export const insertTogether = async ({ a, b, watch }) => {
  await a.query('BEGIN');
  await b.query('BEGIN');
  const codes = [(await a.run(insert(FIRST))).code, (await b.run(insert(SECOND))).code];
  await a.query('COMMIT');
  await b.query('COMMIT');
  return { codes, ...(await saved(watch)) };
};

// 첫째가 넣고 아직 끝내지 않았을 때 둘째가 넣는다. end는 첫째를 끝내는 문장이다.
export const insertWhileOpen = async ({ a, b, watch }, end) => {
  await a.query('BEGIN');
  await a.query(insert(FIRST));
  const second = b.run(insert(SECOND, 7, 20));
  const waiting = await waitingState(watch, b);
  await a.query(end);
  const { code, message, notices } = await second;
  return { waiting, blockedByFirst: waiting.blockers === `{${a.pid}}`, code, message, notices, ...(await saved(watch)) };
};

// begin은 뒤에 온 등록이 트랜잭션을 여는 문장이다. 앞의 등록을 기다린 뒤에 몇 건으로 세는지가 달라진다.
export const lockParent = async ({ a, b, watch }, begin = 'BEGIN') => {
  const lock = 'SELECT id FROM product WHERE id = 7 FOR NO KEY UPDATE';
  await a.query('BEGIN');
  await a.query(lock);
  await b.query(begin);
  const second = b.run(lock);
  const waiting = await waitingState(watch, b);
  const seenByFirst = Number(await a.value(count(FIRST)));
  await a.query(insert(FIRST));
  await a.query('COMMIT');
  const { code } = await second;
  const seenBySecond = Number(await b.value(count(SECOND)));
  await b.query('ROLLBACK');
  return { waiting, code, seenByFirst, seenBySecond, ...(await saved(watch)) };
};

// 두 연결이 약속한 시각에 함께 넣기를 되풀이한다. 오류 코드마다 몇 번 나왔는지 센다.
const race = (start, tries, from) => `
  DO $$
  DECLARE failed text;
  BEGIN
    FOR i IN 1..${tries} LOOP
      WHILE clock_timestamp() < timestamptz '${start}' + i * interval '60 ms' LOOP END LOOP;
      failed := 'ok';
      BEGIN
        INSERT INTO promotion VALUES (${from} + i, i, ${FIRST}, 10, 'RACE');
      EXCEPTION WHEN OTHERS THEN failed := SQLSTATE;
      END;
      COMMIT;
      INSERT INTO race_result VALUES (failed);
      COMMIT;
    END LOOP;
  END $$`;

export const sameMoment = async ({ a, b, watch }, tries = 300) => {
  await watch.query('CREATE TABLE race_result (code text)');
  await a.query("SET deadlock_timeout = '10ms'");
  await b.query("SET deadlock_timeout = '10ms'");
  const start = await watch.value(`SELECT clock_timestamp() + interval '500 ms'`);
  await Promise.all([a.query(race(start, tries, 100_000)), b.query(race(start, tries, 200_000))]);
  const rows = await watch.query('SELECT code, count(*) FROM race_result GROUP BY code ORDER BY code');
  await watch.query('DROP TABLE race_result');
  await a.query('RESET deadlock_timeout');
  await b.query('RESET deadlock_timeout');
  return Object.fromEntries(rows.map(([code, n]) => [code, Number(n)]));
};

// 부모 하나를 지울 때 자식 테이블을 얼마나 읽는지 통계로 센다.
export const deleteParent = async (watch, order) => {
  const read = async () => {
    await watch.query('SELECT pg_stat_force_next_flush()');
    const [row] = await watch.query("SELECT seq_scan, seq_tup_read, idx_scan FROM pg_stat_user_tables WHERE relname = 'order_item'");
    return row.map(Number);
  };
  await watch.query(`DELETE FROM order_item WHERE order_id = ${order}`);
  const before = await read();
  await watch.query(`DELETE FROM orders WHERE id = ${order}`);
  const after = await read();
  return after.map((n, i) => n - before[i]);
};

// 상품 행에 락을 건 동안 그 상품을 가리키는 주문 항목을 저장해 본다.
export const saveItemWhileLocked = async ({ a, b }, lock) => {
  await a.query('BEGIN');
  await a.query(`SELECT id FROM product WHERE id = 7 ${lock}`);
  await b.query("SET lock_timeout = '300ms'");
  await b.query('BEGIN');
  const { code } = await b.run('INSERT INTO order_item VALUES (9000000, 1, 7, 1, 1000)');
  await b.query('ROLLBACK');
  await b.query('RESET lock_timeout');
  await a.query('ROLLBACK');
  return code;
};

// 상대가 열려 있는 동안 55P03을 받고 다시 해 본다. 상대가 끝난 뒤에야 답이 정해진다.
export const retryAfterTimeout = async ({ a, b }, end) => {
  const attempt = async () => {
    await b.query('BEGIN');
    const { code } = await b.run(insert(SECOND));
    await b.query(code === '00000' ? 'COMMIT' : 'ROLLBACK');
    return code;
  };
  await b.query("SET lock_timeout = '200ms'");
  await a.query('BEGIN');
  await a.query(insert(FIRST));
  const codes = [await attempt(), await attempt()];
  await a.query(end);
  codes.push(await attempt());
  await b.query('RESET lock_timeout');
  return codes;
};

// 제약을 건 문장이 끝난 뒤에도 커밋하기 전이면 조회가 막히는지 본다.
export const readWhileAltering = async ({ a, b }, alter) => {
  const read = async () => (await b.run('SELECT count(*) FROM promotion')).code;
  await b.query("SET lock_timeout = '200ms'");
  await a.query('BEGIN');
  await a.query(alter);
  const open = await read();
  await a.query('ROLLBACK');
  const closed = await read();
  await b.query('RESET lock_timeout');
  return { open, closed };
};
