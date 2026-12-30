// PostgreSQL에서 주문의 테이블을 바꾸고 정산의 조회가 어떻게 되는지 본다. 바꾼 것은 매번 되돌린다.
import { openChapter } from '../kafka-common/manuscript.mjs';
import { report, session } from '../tx-common/session.mjs';
import { CHANGES, DIRECT, DOOR, SETUP, TRIES } from './scenes.mjs';

const book = openChapter('service-evolution/04-data-ownership');
const [place, door, rights] = book.codeOf('정산에게는 문만 열어 준다').split(/^-- .*\n/m).slice(1);
const main = await session('main');
await main.rows(SETUP);
await main.rows(place);
await main.rows(door);

const undone = async (work) => {
  await main.rows('BEGIN');
  try { return await work(); } finally { await main.rows('ROLLBACK'); }
};
const apply = async (statements) => {
  for (const sql of statements) { const got = await main.run(sql); if (!got.ok) return got; }
  return { ok: true };
};
const seen = async (sql, right) => {
  const got = await main.run(sql);
  if (!got.ok) return `오류(${got.code})`;
  return got.rows[0].total === right ? '맞음' : `틀린 합계 ${got.rows[0].total.toLocaleString('en-US')}`;
};
const read = (statements, sql, right) => undone(async () => {
  const changed = await apply(statements);
  return changed.ok ? seen(sql, right) : `바꾸기가 막힘(${changed.code})`;
});
const T1 = [];
for (const [name, plain, tended, right] of CHANGES) {
  // 테이블을 바로 읽던 때에는 문이 없었다
  T1.push([name, await read(['DROP VIEW ordering.paid_orders', ...plain], DIRECT, right), await read(plain, DOOR, right), await read(tended, DOOR, right)]);
}

const attempt = (role, sql) => undone(async () => {
  await main.rows(`SET LOCAL ROLE ${role}`);
  const got = await main.run(sql);
  return got.ok ? '됨' : `거절(${got.code})`;
});
const T2 = TRIES.map(([name]) => [name]);
await main.rows('CREATE ROLE shared; GRANT ALL ON SCHEMA ordering, settlement TO shared; GRANT ALL ON ALL TABLES IN SCHEMA ordering, settlement TO shared; ALTER TABLE settlement.lines OWNER TO shared');
for (const [i, [, sql]] of TRIES.entries()) T2[i].push(await attempt('shared', sql));
await main.rows(rights);
await main.rows('GRANT ALL ON SCHEMA settlement TO settlement; ALTER TABLE settlement.lines OWNER TO settlement');
for (const [i, [, sql]] of TRIES.entries()) T2[i].push(await attempt('settlement', sql));
// 문을 고쳐도 열어 준 권한은 남는다
await main.rows(CHANGES[1][2][1]);
const kept = await attempt('settlement', DOOR);
// 나눠서 내주는 뷰는 나누어떨어지지 않는 금액의 나머지를 버린다
const [cut, exact] = await undone(async () => {
  await main.rows("INSERT INTO ordering.orders VALUES (5, 'paid', 1299, 0, '2026-11-22')");
  const { rows } = await main.run("SELECT amount FROM ordering.paid_orders WHERE id = 5");
  const got = await main.run("CREATE OR REPLACE VIEW ordering.paid_orders AS SELECT id, amount / 100.0 AS amount, paid_at FROM ordering.orders WHERE status = 'paid'");
  return [Number(rows[0].amount), got.ok ? '됨' : got.code];
});
// REPEATABLE READ로 먼저 읽기 시작한 쪽은 옛 줄을 새 뷰로 읽는다
await main.rows("CREATE OR REPLACE VIEW ordering.paid_orders AS SELECT id, amount, paid_at FROM ordering.orders WHERE status = 'paid'");
const closing = await session('closing');
await closing.rows('BEGIN ISOLATION LEVEL REPEATABLE READ');
const first = (await closing.run('SELECT count(*)::int AS total FROM settlement.lines')).rows[0].total;
await main.rows('BEGIN');
await apply(CHANGES[1][2]);
await main.rows('COMMIT');
const mixed = (await closing.run(DOOR)).rows[0].total;
await closing.rows('COMMIT');
await closing.end();
report({ T1, T2, kept, cut, exact, first, mixed });
await main.end();
